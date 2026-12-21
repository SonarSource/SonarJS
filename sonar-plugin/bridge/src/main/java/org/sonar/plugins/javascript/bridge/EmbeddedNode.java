/*
 * SonarQube JavaScript Plugin
 * Copyright (C) SonarSource Sàrl
 * mailto:info AT sonarsource DOT com
 *
 * You can redistribute and/or modify this program under the terms of
 * the Sonar Source-Available License Version 1, as published by SonarSource Sàrl.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the Sonar Source-Available License for more details.
 *
 * You should have received a copy of the Sonar Source-Available License
 * along with this program; if not, see https://sonarsource.com/license/ssal/
 */
package org.sonar.plugins.javascript.bridge;

import static java.nio.file.StandardCopyOption.REPLACE_EXISTING;
import static java.nio.file.attribute.PosixFilePermission.OWNER_EXECUTE;
import static java.nio.file.attribute.PosixFilePermission.OWNER_READ;
import static java.nio.file.attribute.PosixFilePermission.OWNER_WRITE;
import static org.sonar.plugins.javascript.bridge.EmbeddedNode.Platform.UNSUPPORTED;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.channels.OverlappingFileLockException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import javax.annotation.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.sonar.plugins.javascript.nodejs.NodeVersion;
import org.sonar.plugins.javascript.nodejs.ProcessWrapper;
import org.tukaani.xz.XZInputStream;

/**
 * Class handling the extraction of the embedded Node.JS runtime
 */
public abstract class EmbeddedNode {

  public static final String VERSION_FILENAME = "version.txt";
  private static final Path DEPLOY_LOCATION = Path.of("js", "node-runtime");
  private static final long EXTRACTION_LOCK_TIMEOUT_NANOS = TimeUnit.SECONDS.toNanos(10);
  private static final long EXTRACTION_LOCK_RETRY_MILLIS = 100;
  private static final Logger LOG = LoggerFactory.getLogger(EmbeddedNode.class);
  private final Path deployLocation;
  private final Platform platform;
  private final Environment env;
  private final ProcessWrapper processWrapper;
  private boolean isAvailable;

  enum Platform {
    WIN_X64("win-x64"),
    LINUX_ARM64("linux-arm64"),
    LINUX_ARM64_MUSL("linux-arm64-musl"),
    LINUX_X64("linux-x64"),
    LINUX_X64_MUSL("linux-x64-musl"),
    DARWIN_ARM64("darwin-arm64"),
    DARWIN_X64("darwin-x64"),
    UNSUPPORTED("");

    private final String resourceDirectory;

    Platform(String resourceDirectory) {
      this.resourceDirectory = resourceDirectory;
    }

    /**
     * Resource paths are relative to the ZIP's resources directory. The Node binary is under
     * bin/ on Unix platforms and at the root of the platform directory on Windows.
     */
    String archiveResourcePath() {
      return switch (this) {
        case UNSUPPORTED -> "";
        case WIN_X64 -> resourceDirectory + "/node.exe.xz";
        default -> resourceDirectory + "/bin/node.xz";
      };
    }

    String versionResourcePath() {
      if (this == UNSUPPORTED) {
        return "";
      }
      return resourceDirectory + "/" + VERSION_FILENAME;
    }

    String binary() {
      return this == WIN_X64 ? "node.exe" : "node";
    }

    static Platform detect(Environment env) {
      var osName = env.getOsName().toLowerCase(Locale.ROOT);
      var arch = Environment.normalizeArchitecture(env.getOsArch());
      boolean x64 = "x86_64".equals(arch);
      boolean arm64 = "aarch64".equals(arch);
      if (osName.contains("windows") && x64) {
        return WIN_X64;
      } else if (osName.contains("linux") && arm64) {
        return env.isMusl() ? LINUX_ARM64_MUSL : LINUX_ARM64;
      } else if (osName.contains("linux") && x64) {
        return env.isMusl() ? LINUX_X64_MUSL : LINUX_X64;
      } else if (osName.contains("mac os") && arm64) {
        return DARWIN_ARM64;
      } else if (osName.contains("mac os") && x64) {
        return DARWIN_X64;
      }
      return UNSUPPORTED;
    }
  }

  protected EmbeddedNode(ProcessWrapper processWrapper, Environment env) {
    this.platform = Platform.detect(env);
    // Different platforms can share a scanner home and use the same Node version.
    this.deployLocation = env
      .getSonarUserHome()
      .resolve(DEPLOY_LOCATION)
      .resolve(platform.resourceDirectory);
    this.env = env;
    this.processWrapper = processWrapper;
  }

  /**
   * Opens the given resource, relative to the resources directory of the resources ZIP, as returned by
   * {@link Platform#archiveResourcePath()} or {@link Platform#versionResourcePath()}. Returns {@code null} if the
   * resource cannot be found, which {@link #deploy()} treats as "no embedded runtime available for this platform"
   * and falls back to the host Node.js.
   */
  protected abstract InputStream openResource(String resourcePath) throws IOException;

  public boolean isAvailable() {
    return platform != UNSUPPORTED && isAvailable;
  }

  /**
   * Extracts the node runtime from the JAR to the given `deployLocation`.
   * Skips the operation if the platform is unsupported, already extracted or missing from the JAR (legacy).
   *
   * @throws IOException
   */
  public void deploy() throws IOException {
    isAvailable = false;
    LOG.info("Detected os: {} arch: {}. Platform: {}", env.getOsName(), env.getOsArch(), platform);
    if (platform == UNSUPPORTED) {
      LOG.debug(
        "Your platform is not supported for embedded Node.js. Falling back to host Node.js."
      );
      return;
    }
    var targetRuntime = binary();
    var targetDirectory = deployLocation;
    var targetVersion = targetDirectory.resolve(VERSION_FILENAME);
    try {
      var availableVersion = readAvailableVersion();
      if (availableVersion == null) {
        if (LOG.isDebugEnabled()) {
          LOG.debug("Embedded node not found for platform {}", platform);
        }
        return;
      }
      LOG.info(
        "Deploy location {}, tagetRuntime: {},  version: {}",
        deployLocation,
        targetRuntime,
        targetVersion
      );
      if (isUpToDate(targetRuntime, targetVersion, availableVersion)) {
        LOG.debug("Skipping node deploy. Deployed node has latest version.");
      } else {
        // a failure here (e.g. the archive cannot be fetched) happens before the deployed runtime is
        // replaced, so whatever was already deployed is left untouched
        downloadAndExtractWithLocking(targetRuntime, targetDirectory, availableVersion);
      }
    } catch (Exception e) {
      logDeployFailure(e);
      return;
    }
    try {
      // we try to run 'node -v' to test that node is working
      var detected = NodeVersion.getVersion(processWrapper, binary().toString());
      LOG.debug("Deployed node version {}", detected);
      isAvailable = true;
    } catch (Exception e) {
      cleanupDeployedRuntime();
      logDeployFailure(e);
    }
  }

  private void logDeployFailure(Exception e) {
    var defaultUserHome = Environment.defaultSonarUserHome();
    LOG.warn(
      """
      Embedded Node.js failed to deploy in {}.
      You can change the location by setting the option `sonar.userHome` or the environment variable `SONAR_USER_HOME`.
      Otherwise, it will default to {}.
      Will fallback to host Node.js.""",
      deployLocation,
      defaultUserHome,
      e
    );
  }

  /**
   * @return the version of the Node.js runtime provided by the analyzer, or {@code null} if there is none for
   * this platform. This is fetched before the (much bigger) archive, which is only needed for extraction.
   */
  private String readAvailableVersion() throws IOException {
    try (var versionIs = openResource(platform.versionResourcePath())) {
      return versionIs == null
        ? null
        : new String(versionIs.readAllBytes(), StandardCharsets.UTF_8);
    }
  }

  private static boolean isUpToDate(
    Path targetRuntime,
    Path targetVersion,
    String availableVersion
  ) throws IOException {
    if (!Files.exists(targetRuntime) || !Files.exists(targetVersion)) {
      return false;
    }
    var currentVersion = Files.readString(targetVersion);
    LOG.debug(
      "Currently installed Node.js version: {}. Available version in analyzer: {}",
      currentVersion,
      availableVersion
    );
    return availableVersion.equals(currentVersion);
  }

  private void cleanupDeployedRuntime() {
    deleteIfExists(binary());
    deleteIfExists(deployLocation.resolve(VERSION_FILENAME));
  }

  private static void deleteIfExists(Path path) {
    try {
      Files.deleteIfExists(path);
    } catch (IOException cleanupError) {
      LOG.debug("Failed to cleanup embedded Node.js artifact {}", path, cleanupError);
    }
  }

  /**
   * Fetches the archive, then creates the `targetDirectory` and extracts the archive to `targetRuntime`.
   * The (potentially slow) fetch happens before the extraction lock is taken, so that the lock is only held for
   * the extraction itself and concurrent scans don't time out waiting on a download. Once the lock is held,
   * the installed version is checked again in case another scan installed the runtime in the meantime.
   * Writes `version` to `targetDirectory`/VERSION_FILENAME
   */
  private void downloadAndExtractWithLocking(
    Path targetRuntime,
    Path targetDirectory,
    String version
  ) throws IOException {
    var targetLockFile = targetDirectory.resolve("lockfile");
    var targetVersion = targetDirectory.resolve(VERSION_FILENAME);
    Files.createDirectories(targetDirectory);
    try (var archive = openResource(platform.archiveResourcePath())) {
      if (archive == null) {
        throw new IOException("Embedded node archive not found for platform " + platform);
      }
      extractWithLocking(targetRuntime, version, targetLockFile, targetVersion, archive);
    }
  }

  private void extractWithLocking(
    Path targetRuntime,
    String version,
    Path targetLockFile,
    Path targetVersion,
    InputStream archive
  ) throws IOException {
    try (
      var channel = FileChannel.open(
        targetLockFile,
        StandardOpenOption.CREATE,
        StandardOpenOption.WRITE
      );
      var lock = acquireExtractionLock(channel)
    ) {
      LOG.debug("Lock acquired for extraction");
      if (isUpToDate(targetRuntime, targetVersion, version)) {
        LOG.debug("Skipping node extraction. Another process already installed it.");
      } else {
        extract(archive, targetRuntime);
        Files.writeString(targetVersion, version);
      }
    }
  }

  private static FileLock acquireExtractionLock(FileChannel channel) throws IOException {
    var start = System.nanoTime();
    var lock = tryLock(channel);
    if (lock == null) {
      LOG.debug("Lock taken, waiting for Node.js extraction.");
    }
    while (lock == null) {
      if (System.nanoTime() - start >= EXTRACTION_LOCK_TIMEOUT_NANOS) {
        throw new IOException("Timed out waiting for the Node.js extraction lock");
      }
      try {
        Thread.sleep(EXTRACTION_LOCK_RETRY_MILLIS);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw new IOException("Interrupted while waiting for the Node.js extraction lock", e);
      }
      lock = tryLock(channel);
    }
    return lock;
  }

  @Nullable
  private static FileLock tryLock(FileChannel channel) throws IOException {
    try {
      return channel.tryLock();
    } catch (OverlappingFileLockException e) {
      // Another analysis in this JVM holds the lock. Other JVMs cause tryLock() to return null.
      return null;
    }
  }

  /**
   * Expects an InputStream to a xz-compressed file ending in `.xz` like `node.xz` and
   * extracts it into the given target Path.
   * <p>
   * Skips extraction if target file already exists.
   *
   * @param source Path for the file to extract
   * @throws IOException
   */
  private void extract(InputStream source, Path target) throws IOException {
    // extract next to the target, then move: a failing extraction never leaves a corrupted runtime behind
    var temporary = target.resolveSibling(target.getFileName() + ".tmp");
    try {
      try (
        var stream = new BufferedInputStream(source);
        var archive = new XZInputStream(stream);
        var os = Files.newOutputStream(temporary)
      ) {
        LOG.debug("Extracting embedded node to {}", target);
        int nextBytes;
        byte[] buf = new byte[8 * 1024 * 1024];
        while ((nextBytes = archive.read(buf)) > -1) {
          os.write(buf, 0, nextBytes);
        }
      }
      if (platform != Platform.WIN_X64) {
        Files.setPosixFilePermissions(temporary, Set.of(OWNER_EXECUTE, OWNER_READ, OWNER_WRITE));
      }
      Files.move(temporary, target, REPLACE_EXISTING);
    } finally {
      Files.deleteIfExists(temporary);
    }
  }

  /**
   * @return the path to the binary once it has been decompressed
   */
  public Path binary() {
    return deployLocation.resolve(platform.binary());
  }
}
