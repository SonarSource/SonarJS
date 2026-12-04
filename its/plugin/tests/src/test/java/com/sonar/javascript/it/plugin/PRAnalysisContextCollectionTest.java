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
package com.sonar.javascript.it.plugin;

import static com.sonar.javascript.it.plugin.OrchestratorStarter.JAVASCRIPT_PLUGIN_LOCATION;
import static com.sonar.javascript.it.plugin.PRAnalysisTest.assertMainBranchAnalysis;
import static com.sonar.javascript.it.plugin.PRAnalysisTest.assertPullRequestAnalysis;
import static com.sonar.javascript.it.plugin.PRAnalysisTest.getBranchScannerIn;
import static com.sonar.javascript.it.plugin.PRAnalysisTest.getMasterScannerIn;
import static org.assertj.core.api.Assertions.assertThat;

import com.sonar.javascript.it.plugin.PRAnalysisTest.Main;
import com.sonar.javascript.it.plugin.PRAnalysisTest.PR;
import com.sonar.javascript.it.plugin.PRAnalysisTest.TestProject;
import com.sonar.javascript.it.plugin.assertj.BuildResultAssert;
import com.sonar.orchestrator.Orchestrator;
import com.sonar.orchestrator.build.BuildResult;
import com.sonar.orchestrator.build.SonarScanner;
import com.sonar.orchestrator.container.Edition;
import com.sonar.orchestrator.junit5.OrchestratorExtension;
import com.sonar.orchestrator.locator.FileLocation;
import com.sonar.orchestrator.locator.MavenLocation;
import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Runs the pull request analyses of {@link PRAnalysisTest} with SQAA context collection active, and checks that both
 * analyses record the context and that the server stores it.
 *
 * <p>Collection is active only when the server grants the Agentic Analysis entitlement, which needs a LicenseSpring
 * license. {@link PRAnalysisTest} keeps the legacy test license, so it still covers the analysis without collection.
 *
 * <p>The checks differ by platform:
 * <ul>
 *   <li>On every platform, each analysis must record the context: the filesystem snapshot and the program metadata
 *   that WebSensor writes. Windows paths in that context are SonarJS code, so this also runs on Windows.</li>
 *   <li>On Linux and macOS, the scanner must also publish the context, and the server must store both items. The
 *   server stores them with the {@code FILESYSTEM} agentic storage, to avoid needing S3 credentials in CI.</li>
 *   <li>On Windows, the publish and storage checks are skipped. SonarQube Server does not support a shared filesystem
 *   for agentic storage on Windows and requires S3 there. See "Run SonarQube Server from a ZIP file" in the "Deploying
 *   on Windows" page of the SonarQube Server 2026.6 documentation. With {@code FILESYSTEM}, the server calls
 *   {@code Files.setPosixFilePermissions}, which throws on NTFS, and it answers every upload with HTTP 500.</li>
 * </ul>
 */
class PRAnalysisContextCollectionTest {

  private static final Logger LOG = LoggerFactory.getLogger(PRAnalysisContextCollectionTest.class);

  // SonarQube Server 2026.5.6 (LATEST_RELEASE) rejects the LicenseSpring staging license with "The license is not
  // correct for this edition", while 2026.6 and 2027.1 activate it. Go back to sonar.runtimeVersion once 2026.6 is
  // released.
  private static final String SONARQUBE_VERSION = "DEV[2026.6]";

  // Prefix of the directory where WebSensor records the SQAA context (filesystem snapshot and program metadata)
  private static final String FILESYSTEM_CACHE_DIR_PREFIX = "sonarjs-filesystem-cache-";
  private static final String FILESYSTEM_SNAPSHOT = "archive.pb.gz";
  private static final String PROGRAM_METADATA = "analysis-metadata.pb.gz";

  // The server stores the uploaded context items asynchronously, in Compute Engine tasks
  private static final Duration CONTEXT_STORAGE_TIMEOUT = Duration.ofMinutes(2);

  // Logged by the scanner engine, not by SonarJS, when the server rejects the context upload
  private static final String CONTEXT_PUBLISH_FAILURE = "Failed to publish context";

  // SonarQube Server supports FILESYSTEM agentic storage on Linux and macOS only: Windows requires S3
  private static final boolean SERVER_STORES_CONTEXT = OS.current() != OS.WINDOWS;

  private static Orchestrator orchestrator;

  // Where the server stores the SQAA context items uploaded by the scanner
  @TempDir
  static Path agenticStorageDir;

  @TempDir
  private Path gitBaseDir;

  @ParameterizedTest
  @ValueSource(strings = { "js", "ts" })
  void shouldRecordSqaaContextInPullRequestAnalyses(String language) {
    var testProject = TestProject.fromName(language);
    var projectKey = testProject.getProjectKey();
    var projectPath = gitBaseDir.resolve(projectKey).toAbsolutePath();

    OrchestratorStarter.setProfiles(
      orchestrator,
      projectKey,
      Map.of(testProject.getProfileName(), testProject.getLanguage())
    );

    try (var gitExecutor = testProject.createIn(projectPath)) {
      gitExecutor.execute(git -> git.checkout().setName(Main.BRANCH));
      var mainWorkDir = scannerWorkDir(projectPath, Main.BRANCH);
      var mainBuildResult = scanWith(getMasterScannerIn(projectPath, projectKey), mainWorkDir);
      assertContextStored(
        language + " " + Main.BRANCH,
        mainBuildResult,
        assertContextRecorded(mainBuildResult, mainWorkDir)
      );
      assertMainBranchAnalysis(orchestrator, mainBuildResult, projectKey, language);

      gitExecutor.execute(git -> git.checkout().setName(PR.BRANCH));
      var prWorkDir = scannerWorkDir(projectPath, PR.BRANCH);
      var prBuildResult = scanWith(getBranchScannerIn(projectPath, projectKey), prWorkDir);
      assertContextStored(
        language + " " + PR.BRANCH,
        prBuildResult,
        assertContextRecorded(prBuildResult, prWorkDir)
      );
      assertPullRequestAnalysis(orchestrator, prBuildResult, projectKey, language);
    }
  }

  /**
   * A dedicated working directory per analysis, outside the project sources, so that the context files of one
   * analysis can never be taken for those of the next one.
   */
  private static Path scannerWorkDir(Path projectDir, String analysis) {
    return projectDir.resolveSibling(projectDir.getFileName() + "-scannerwork-" + analysis);
  }

  private static BuildResult scanWith(SonarScanner scanner, Path workDir) {
    var result = orchestrator.executeBuild(
      scanner.setProperty("sonar.working.directory", workDir.toString())
    );
    assertThat(result.isSuccess()).isTrue();
    return result;
  }

  /**
   * Fails when SQAA context collection is inactive, instead of letting the cache assertions pass on the
   * non-recording code path.
   *
   * @return the directory that holds the recorded filesystem snapshot and program metadata
   */
  private static Path assertContextRecorded(BuildResult buildResult, Path workDir) {
    BuildResultAssert.assertThat(buildResult)
      .doesNotLog("Could not configure the JavaScript filesystem cache")
      .doesNotLog("The JavaScript filesystem cache context was not created")
      .doesNotLog("Could not publish the JavaScript filesystem cache context");

    List<Path> contextDirs;
    try (var files = Files.list(workDir)) {
      contextDirs = files
        .filter(file -> file.getFileName().toString().startsWith(FILESYSTEM_CACHE_DIR_PREFIX))
        .toList();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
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
   * Checks that the scanner published the recorded context, then waits until the server has stored both recorded
   * files. With the FILESYSTEM storage, the server writes each item to {@code context-items/<sha256>}, so the items
   * are found by the SHA-256 of the recorded files.
   *
   * <p>Does nothing on Windows, where the server does not support the FILESYSTEM storage (see the class comment).
   */
  private static void assertContextStored(
    String analysis,
    BuildResult buildResult,
    Path contextDir
  ) {
    if (!SERVER_STORES_CONTEXT) {
      return;
    }
    // A rejected upload is only logged and does not fail the scan. Fail here, instead of waiting for the timeout.
    BuildResultAssert.assertThat(buildResult)
      .as("The scanner could not publish the SQAA context; see the server log for the cause")
      .doesNotLog(CONTEXT_PUBLISH_FAILURE);

    var itemsDir = agenticStorageDir.resolve("context-items");
    var expectedItems = List.of(
      itemsDir.resolve(sha256(contextDir.resolve(FILESYSTEM_SNAPSHOT))),
      itemsDir.resolve(sha256(contextDir.resolve(PROGRAM_METADATA)))
    );
    var start = Instant.now();
    var storedAtFirstCheck = expectedItems.stream().filter(Files::isRegularFile).count();
    var deadline = start.plus(CONTEXT_STORAGE_TIMEOUT);
    while (
      !expectedItems.stream().allMatch(Files::isRegularFile) && Instant.now().isBefore(deadline)
    ) {
      try {
        Thread.sleep(1000);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw new IllegalStateException("Interrupted while waiting for the stored SQAA context", e);
      }
    }
    // Temporary (JS-3043): shows in CI whether the server stores the items during the upload, so that no wait is
    // needed. If every analysis logs 2/2 stored at the first check, replace the polling with a single check.
    LOG.info(
      "[SQAA context storage] {}: {}/{} item(s) stored at the first check, waited {} ms",
      analysis,
      storedAtFirstCheck,
      expectedItems.size(),
      Duration.between(start, Instant.now()).toMillis()
    );
    assertThat(expectedItems)
      .as("SQAA context items stored by the server within %s", CONTEXT_STORAGE_TIMEOUT)
      .allSatisfy(item -> assertThat(item).isRegularFile());
  }

  private static String sha256(Path file) {
    try {
      var digest = MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file));
      return HexFormat.of().formatHex(digest);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  @BeforeAll
  static void startOrchestrator() {
    var builder = OrchestratorExtension.builderEnv()
      .useDefaultAdminCredentialsForBuilds(true)
      .setSonarVersion(SONARQUBE_VERSION)
      // The other suite orchestrators may already be running on the default web port
      .setServerProperty("sonar.web.port", Integer.toString(TestUtils.findOpenPort()))
      // AI CodeFix is not exercised by these ITs and only adds unrelated server warnings
      .setServerProperty("sonar.ai.codefix.hidden", "true")
      .addPlugin(JAVASCRIPT_PLUGIN_LOCATION)
      .addPlugin(
        FileLocation.byWildcardMavenFilename(
          new File("../plugins/consumer-plugin/target"),
          "consumer-plugin-*.jar"
        )
      )
      // The LicenseSpring license is valid for the Enterprise distribution only, not for ENTERPRISE_LW.
      // Orchestrator still removes the bundled plugins, so the bundled JavaScript analyzer is not loaded.
      .setEdition(Edition.ENTERPRISE)
      .activateLicenseSpringLicense()
      // The context items are stored in S3 by default, which needs AWS credentials. Store them locally instead.
      .setServerProperty("sonar.agentic.storage.type", "FILESYSTEM")
      .setServerProperty(
        "sonar.agentic.storage.filesystem.base-dir",
        agenticStorageDir.toAbsolutePath().toString()
      )
      // The Armor plugin has its own version numbers, so the server version alias does not apply to it
      .addPlugin(MavenLocation.of("com.sonarsource.armor", "sonar-jasmin-plugin", "LATEST_RELEASE"))
      .addPlugin(
        MavenLocation.of("org.sonarsource.config", "sonar-config-plugin", "LATEST_RELEASE")
      );

    for (var testProject : List.of(TestProject.JS, TestProject.TS)) {
      builder.restoreProfileAtStartup(FileLocation.ofClasspath(testProject.getProfileFile()));
    }

    orchestrator = builder.build();
    // Installation of the SQ server in orchestrator is not thread-safe, so we need to synchronize
    synchronized (OrchestratorStarter.class) {
      orchestrator.start();
    }
  }

  @AfterAll
  static void stopOrchestrator() {
    orchestrator.stop();
  }
}
