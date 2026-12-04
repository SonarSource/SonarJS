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
package com.sonar.javascript.it.plugin.sqaa;

import static org.assertj.core.api.Assertions.assertThat;

import com.sonar.javascript.it.plugin.assertj.BuildResultAssert;
import com.sonar.orchestrator.Orchestrator;
import com.sonar.orchestrator.build.BuildResult;
import com.sonar.orchestrator.build.SonarScanner;
import com.sonar.orchestrator.container.Edition;
import com.sonar.orchestrator.junit5.OrchestratorExtensionBuilder;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.condition.OS;

/**
 * Sets up SQAA context collection for an IT server and its scans, and checks what each scan collected.
 *
 * <p>Collection is active only when the server grants the Agentic Analysis entitlement, which needs a LicenseSpring
 * license, and when the scan does not disable it with {@value #COLLECTION_PROPERTY}. That scanner property defaults to
 * {@code true}, so scans that do not test collection disable it with {@link #withCollectionDisabled}. The same server
 * then covers the analysis with and without collection.
 *
 * <p>The collection checks differ by platform:
 * <ul>
 *   <li>On every platform, each analysis with collection must record the context: the filesystem snapshot and the
 *   program metadata that WebSensor writes. Windows paths in that context are SonarJS code, so this also runs on
 *   Windows. Each analysis without collection must record nothing.</li>
 *   <li>On Linux and macOS, the scanner must also publish the context, and the server must register it: under the
 *   right project, branch, analysis and kind, with both items, the hashes of the recorded files and the expected
 *   metadata, and with both items in storage. See {@link SqaaContextVerifier}. The server stores the items with the
 *   {@code FILESYSTEM} agentic storage, to avoid needing S3 credentials in CI.</li>
 *   <li>On Windows, the publish and storage checks are skipped. SonarQube Server does not support a shared filesystem
 *   for agentic storage on Windows and requires S3 there. See "Run SonarQube Server from a ZIP file" in the "Deploying
 *   on Windows" page of the SonarQube Server 2026.6 documentation. With {@code FILESYSTEM}, the server calls
 *   {@code Files.setPosixFilePermissions}, which throws on NTFS, and it answers every upload with HTTP 500.</li>
 * </ul>
 *
 * <p>Usage: create it before the server, pass the server builder to {@link #configureServer}, call
 * {@link #serverStarted} once the server runs, then check each scan with {@link #assertCollected} or
 * {@link #assertNotCollected}.
 */
public final class SqaaContextCollection {

  // Scanner property that turns SQAA context collection on or off for one scan
  public static final String COLLECTION_PROPERTY = "sonar.vortex.collection.enabled";

  // Logged by the scanner engine, not by SonarJS, when a scan sets COLLECTION_PROPERTY to false
  private static final String COLLECTION_DISABLED =
    "A3S context collection disabled via " + COLLECTION_PROPERTY;

  // Logged by the scanner engine, not by SonarJS, when the server rejects the context upload
  private static final String PUBLISH_FAILURE = "Failed to publish context";

  // Prefix of the directory where WebSensor records the SQAA context (filesystem snapshot and program metadata)
  private static final String FILESYSTEM_CACHE_DIR_PREFIX = "sonarjs-filesystem-cache-";
  private static final String FILESYSTEM_SNAPSHOT = "archive.pb.gz";
  private static final String PROGRAM_METADATA = "analysis-metadata.pb.gz";

  // Kind and item IDs under which WebSensor publishes the SQAA context (see FilesystemCacheContext)
  private static final String CONTEXT_KIND = "javascript";
  private static final String FILESYSTEM_SNAPSHOT_ITEM_ID = "filesystem-cache";
  private static final String PROGRAM_METADATA_ITEM_ID = "analysis-metadata";

  // SonarQube Server supports FILESYSTEM agentic storage on Linux and macOS only: Windows requires S3
  private static final boolean SERVER_STORES_CONTEXT = OS.current() != OS.WINDOWS;

  private final Path storageDir;
  private final Path signingSecretFile;
  private SqaaContextVerifier verifier;

  /**
   * @param storageDir where the server stores the SQAA context items uploaded by the scanner
   * @param secretDir where to write the instance secret the server derives the key of the signed private SQAA context
   * API from
   */
  public SqaaContextCollection(Path storageDir, Path secretDir) {
    this.storageDir = storageDir.toAbsolutePath();
    this.signingSecretFile = A3SContextsClient.newSigningSecretFile(secretDir).toAbsolutePath();
  }

  /**
   * Makes the server grant SQAA context collection and store the context items locally.
   */
  public OrchestratorExtensionBuilder configureServer(OrchestratorExtensionBuilder builder) {
    return (
      builder
        // SQAA context collection needs the Agentic Analysis entitlement, which only a LicenseSpring license gives.
        // The LicenseSpring license is valid for the Enterprise distribution only, not for ENTERPRISE_LW.
        // Orchestrator still removes the bundled plugins, so the bundled JavaScript analyzer is not loaded.
        .setEdition(Edition.ENTERPRISE)
        .activateLicenseSpringLicense()
        // The context items are stored in S3 by default, which needs AWS credentials. Store them locally instead.
        .setServerProperty("sonar.agentic.storage.type", "FILESYSTEM")
        .setServerProperty("sonar.agentic.storage.filesystem.base-dir", storageDir.toString())
        // Lets SqaaContextVerifier sign its calls to the private SQAA context API, as system-to-system callers do
        .setServerProperty(
          A3SContextsClient.SIGNING_SECRET_FILE_PROPERTY,
          signingSecretFile.toString()
        )
    );
  }

  public void serverStarted(Orchestrator orchestrator) {
    verifier = new SqaaContextVerifier(orchestrator, signingSecretFile, storageDir);
  }

  /**
   * For scans that do not test collection, since the server grants it.
   */
  public static SonarScanner withCollectionDisabled(SonarScanner scanner) {
    return scanner.setProperty(COLLECTION_PROPERTY, "false");
  }

  /**
   * Turns collection on or off for a scan whose collection is checked with {@link #assertCollected} or
   * {@link #assertNotCollected}.
   *
   * @param workDir a working directory of its own for this scan, see {@link #scannerWorkDir}
   */
  public static SonarScanner withCollection(SonarScanner scanner, boolean enabled, Path workDir) {
    return scanner
      .setProperty(COLLECTION_PROPERTY, Boolean.toString(enabled))
      .setProperty("sonar.working.directory", workDir.toString());
  }

  /**
   * A dedicated working directory per analysis, outside the project sources, so that the context files of one
   * analysis can never be taken for those of the next one.
   */
  public static Path scannerWorkDir(Path projectDir, String analysis) {
    return projectDir.resolveSibling(projectDir.getFileName() + "-scannerwork-" + analysis);
  }

  /**
   * Checks that a scan set up with {@code withCollection(scanner, true, workDir)} recorded the context, and that the
   * server registered it.
   *
   * @param branchName the branch name, or the pull request key for a pull request analysis
   */
  public void assertCollected(
    BuildResult buildResult,
    Path workDir,
    String projectKey,
    String branchName,
    Path projectDir
  ) {
    assertRegistered(
      buildResult,
      assertRecorded(buildResult, workDir),
      projectKey,
      branchName,
      projectDir
    );
  }

  /**
   * Checks that a scan set up with {@code withCollection(scanner, false, workDir)} recorded no context.
   */
  public void assertNotCollected(BuildResult buildResult, Path workDir) {
    assertNotRecorded(buildResult, workDir);
  }

  /**
   * Fails when SQAA context collection is inactive, instead of letting the other assertions pass on the
   * non-recording code path.
   *
   * @return the directory that holds the recorded filesystem snapshot and program metadata
   */
  private static Path assertRecorded(BuildResult buildResult, Path workDir) {
    BuildResultAssert.assertThat(buildResult)
      .doesNotLog(COLLECTION_DISABLED)
      .doesNotLog("Could not configure the JavaScript filesystem cache")
      .doesNotLog("The JavaScript filesystem cache context was not created")
      .doesNotLog("Could not publish the JavaScript filesystem cache context");

    var contextDirs = listContextDirs(workDir);
    assertThat(contextDirs)
      .as(
        "SQAA context collection is not active: no %s* directory in %s. " +
          "Check that the LicenseSpring license is activated and grants Agentic Analysis.",
        FILESYSTEM_CACHE_DIR_PREFIX,
        workDir
      )
      .hasSize(1);
    var contextDir = contextDirs.get(0);
    assertThat(contextDir.resolve(FILESYSTEM_SNAPSHOT)).as("filesystem snapshot").isNotEmptyFile();
    assertThat(contextDir.resolve(PROGRAM_METADATA)).as("program metadata").isNotEmptyFile();
    return contextDir;
  }

  /**
   * Fails when the scan disabled collection but still recorded the context, so that the analysis without collection
   * stays tested even though the server grants collection.
   */
  private static void assertNotRecorded(BuildResult buildResult, Path workDir) {
    BuildResultAssert.assertThat(buildResult).logsAtLeastOnce(COLLECTION_DISABLED);
    assertThat(listContextDirs(workDir))
      .as("SQAA context recorded although %s is false", COLLECTION_PROPERTY)
      .isEmpty();
  }

  private static List<Path> listContextDirs(Path workDir) {
    try (var files = Files.list(workDir)) {
      return files
        .filter(file -> file.getFileName().toString().startsWith(FILESYSTEM_CACHE_DIR_PREFIX))
        .toList();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  /**
   * Checks that the scanner published the recorded context and that the server registered it with the SonarJS kind,
   * item IDs, recorded files and metadata. The generic checks are in {@link SqaaContextVerifier}.
   *
   * <p>Does nothing on Windows, where the server does not support the FILESYSTEM storage (see the class comment).
   */
  private void assertRegistered(
    BuildResult buildResult,
    Path contextDir,
    String projectKey,
    String branchName,
    Path projectDir
  ) {
    if (!SERVER_STORES_CONTEXT) {
      return;
    }
    // A rejected upload is only logged and does not fail the scan, so check the log first for a clear failure
    BuildResultAssert.assertThat(buildResult)
      .as("The scanner could not publish the SQAA context; see the server log for the cause")
      .doesNotLog(PUBLISH_FAILURE);

    if (verifier == null) {
      throw new IllegalStateException("serverStarted was not called");
    }
    verifier.assertContextRegistered(
      buildResult,
      projectKey,
      branchName,
      CONTEXT_KIND,
      Map.of(
        FILESYSTEM_SNAPSHOT_ITEM_ID,
        contextDir.resolve(FILESYSTEM_SNAPSHOT),
        PROGRAM_METADATA_ITEM_ID,
        contextDir.resolve(PROGRAM_METADATA)
      ),
      metadata -> {
        // The analysis configuration, which a replay needs to find the project files
        var configuration = metadata.getAsJsonObject("configuration");
        assertThat(configuration)
          .as("configuration in the context metadata: %s", metadata)
          .isNotNull();
        assertThat(realPath(Path.of(configuration.get("baseDir").getAsString())))
          .as("project base directory in the context metadata")
          .isEqualTo(realPath(projectDir));
      }
    );
  }

  private static Path realPath(Path path) {
    try {
      return path.toRealPath();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
