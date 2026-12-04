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
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;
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
  private static final String DEPLOY_LOCATION = Path.of("js", "node-runtime").toString();
  private static final long EXTRACTION_LOCK_WAIT_TIME_MILLIS = 10000;
  private static final Logger LOG = LoggerFactory.getLogger(EmbeddedNode.class);
  private final Path deployLocation;
  private final Platform platform;
  private final Environment env;
  private final ProcessWrapper processWrapper;
  private boolean isAvailable;

  enum Platform {
    WIN_X64,
    LINUX_ARM64,
    LINUX_X64,
    LINUX_X64_MUSL,
    DARWIN_ARM64,
    DARWIN_X64,
    UNSUPPORTED;

    /**
     * Resource paths for {@link ScannerEmbeddedNode}, relative to the resources
     * directory of the ZIP. The compressed binary (but not
     * {@code version.txt}) sits under a {@code bin/} folder on every platform except Windows - that mirrors the
     * layout of the unpacked {@code nodejs-runtime} artifact
     * ({@code target/downloads/runtimes/<platform>/...}), which the ZIP's {@code resources/} folder copies
     * verbatim.
     */
    String archiveResourcePath() {
      return switch (this) {
        case WIN_X64 -> "win-x64/node.exe.xz";
        case LINUX_ARM64 -> "linux-arm64/bin/node.xz";
        case LINUX_X64 -> "linux-x64/bin/node.xz";
        case LINUX_X64_MUSL -> "linux-x64-musl/bin/node.xz";
        case DARWIN_ARM64 -> "darwin-arm64/bin/node.xz";
        case DARWIN_X64 -> "darwin-x64/bin/node.xz";
        default -> "";
      };
    }

    String versionResourcePath() {
      return switch (this) {
        case WIN_X64 -> "win-x64/" + VERSION_FILENAME;
        case LINUX_ARM64 -> "linux-arm64/" + VERSION_FILENAME;
        case LINUX_X64 -> "linux-x64/" + VERSION_FILENAME;
        case LINUX_X64_MUSL -> "linux-x64-musl/" + VERSION_FILENAME;
        case DARWIN_ARM64 -> "darwin-arm64/" + VERSION_FILENAME;
        case DARWIN_X64 -> "darwin-x64/" + VERSION_FILENAME;
        default -> "";
      };
    }

    /**
     * @return the correct binary name depending on the platform: `node` or `node.exe`
     */
    String binary() {
      if (this == WIN_X64) {
        return "node.exe";
      } else {
        return "node";
      }
    }

    /**
     * @return The platform where this code is running
     */
    static Platform detect(Environment env) {
      var osName = env.getOsName();
      var lowerCaseOsName = osName.toLowerCase(Locale.ROOT);
      if (osName.contains("Windows") && isX64(env)) {
        return WIN_X64;
      } else if (lowerCaseOsName.contains("linux") && isARM64(env)) {
        return LINUX_ARM64;
      } else if (lowerCaseOsName.contains("linux") && isX64(env)) {
        return env.isAlpine() ? LINUX_X64_MUSL : LINUX_X64;
      } else if (lowerCaseOsName.contains("mac os") && isARM64(env)) {
        return DARWIN_ARM64;
      } else if (lowerCaseOsName.contains("mac os") && isX64(env)) {
        return DARWIN_X64;
      }
      return UNSUPPORTED;
    }

    private static boolean isX64(Environment env) {
      return env.getOsArch().contains("amd64");
    }

    private static boolean isARM64(Environment env) {
      return env.getOsArch().contains("aarch64");
    }
  }

  protected EmbeddedNode(ProcessWrapper processWrapper, Environment env) {
    this.platform = Platform.detect(env);
    this.deployLocation = runtimeCachePathFrom(env.getSonarUserHome());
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

  /**
   * @return a path to `DEPLOY_LOCATION` from the given `baseDir`
   */
  private static Path runtimeCachePathFrom(Path baseDir) {
    return baseDir.resolve(DEPLOY_LOCATION);
  }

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
    LOG.info(
      "Detected os: {} arch: {} alpine: {}. Platform: {}",
      env.getOsName(),
      env.getOsArch(),
      env.isAlpine(),
      platform
    );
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

  private static boolean isUpToDate(Path targetRuntime, Path targetVersion, String availableVersion)
    throws IOException {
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
      var fos = new FileOutputStream(targetLockFile.toString());
      var channel = fos.getChannel()
    ) {
      var lock = channel.tryLock();
      if (lock != null) {
        try {
          LOG.debug("Lock acquired for extraction");
          if (isUpToDate(targetRuntime, targetVersion, version)) {
            LOG.debug("Skipping node extraction. Another process already installed it.");
          } else {
            extract(archive, targetRuntime);
            Files.writeString(targetVersion, version);
          }
        } finally {
          lock.release();
        }
      } else {
        waitForOtherProcess();
      }
    }
  }

  private static void waitForOtherProcess() {
    try {
      LOG.debug(
        "Lock taken, waiting {}ms for other process to extract node runtime.",
        EXTRACTION_LOCK_WAIT_TIME_MILLIS
      );
      Thread.sleep(EXTRACTION_LOCK_WAIT_TIME_MILLIS);
    } catch (InterruptedException e) {
      LOG.warn("Interrupted while waiting for another process to extract the node runtime.");
      Thread.currentThread().interrupt();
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
