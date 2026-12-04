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
import com.sonar.orchestrator.build.BuildResult;
import com.sonar.orchestrator.build.SonarScanner;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.condition.OS;

/**
 * Sets up SQAA context collection for the scans of an IT server, and checks what each scan collected. The server is
 * set up with {@link SqaaServerSetup}.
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
 * <p>Usage: get it from {@link SqaaServerSetup#connect}, prepare each scan with {@link #prepareScan}, run
 * {@link Scan#scanner()}, then check the result with {@link Scan#assertCollection}.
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

  private final SqaaContextVerifier verifier;

  /**
   * Created by {@link SqaaServerSetup#connect}, once the server runs.
   */
  SqaaContextCollection(SqaaContextVerifier verifier) {
    this.verifier = verifier;
  }

  /**
   * For scans that do not test collection, since the server grants it.
   */
  public static SonarScanner withCollectionDisabled(SonarScanner scanner) {
    return scanner.setProperty(COLLECTION_PROPERTY, "false");
  }

  /**
   * Turns collection on or off for one scan, and gives the scan a working directory of its own, outside the project
   * sources, so that the context files of one analysis can never be taken for those of the next one.
   *
   * @param branchName the branch name, or the pull request key for a pull request analysis
   */
  public Scan prepareScan(
    SonarScanner scanner,
    boolean collectionEnabled,
    String projectKey,
    String branchName,
    Path projectDir
  ) {
    var workDir = projectDir.resolveSibling(
      projectDir.getFileName() + "-scannerwork-" + branchName
    );
    scanner
      .setProperty(COLLECTION_PROPERTY, Boolean.toString(collectionEnabled))
      .setProperty("sonar.working.directory", workDir.toString());
    return new Scan(scanner, collectionEnabled, projectKey, branchName, projectDir, workDir);
  }

  /**
   * A scan prepared by {@link #prepareScan}, which knows what to check once it ran.
   */
  public final class Scan {

    private final SonarScanner scanner;
    private final boolean collectionEnabled;
    private final String projectKey;
    private final String branchName;
    private final Path projectDir;
    private final Path workDir;

    private Scan(
      SonarScanner scanner,
      boolean collectionEnabled,
      String projectKey,
      String branchName,
      Path projectDir,
      Path workDir
    ) {
      this.scanner = scanner;
      this.collectionEnabled = collectionEnabled;
      this.projectKey = projectKey;
      this.branchName = branchName;
      this.projectDir = projectDir;
      this.workDir = workDir;
    }

    public SonarScanner scanner() {
      return scanner;
    }

    /**
     * With collection, checks that the scan recorded the context and that the server registered it. Without
     * collection, checks that the scan recorded nothing.
     */
    public void assertCollection(BuildResult buildResult) {
      if (collectionEnabled) {
        assertRegistered(buildResult, assertRecorded(buildResult, workDir));
      } else {
        assertNotRecorded(buildResult, workDir);
      }
    }

    /**
     * Checks that the scanner published the recorded context and that the server registered it with the SonarJS kind,
     * item IDs, recorded files and metadata. The generic checks are in {@link SqaaContextVerifier}.
     *
     * <p>Does nothing on Windows, where the server does not support the FILESYSTEM storage (see the class comment).
     */
    private void assertRegistered(BuildResult buildResult, Path contextDir) {
      if (!SERVER_STORES_CONTEXT) {
        return;
      }
      // A rejected upload is only logged and does not fail the scan, so check the log first for a clear failure
      BuildResultAssert.assertThat(buildResult)
        .as("The scanner could not publish the SQAA context; see the server log for the cause")
        .doesNotLog(PUBLISH_FAILURE);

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

  private static Path realPath(Path path) {
    try {
      return path.toRealPath();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
