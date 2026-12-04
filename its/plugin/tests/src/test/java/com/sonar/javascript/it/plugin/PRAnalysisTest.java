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
import static com.sonar.javascript.it.plugin.OrchestratorStarter.getIssues;
import static com.sonar.javascript.it.plugin.OrchestratorStarter.getSonarScanner;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import com.sonar.javascript.it.plugin.assertj.BuildResultAssert;
import com.sonar.javascript.it.plugin.assertj.Measures;
import com.sonar.javascript.it.plugin.assertj.MeasuresAssert;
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
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.concurrent.Callable;
import java.util.function.Function;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.sonarqube.ws.Issues;

/**
 * Pull request analyses, on a server that grants SQAA context collection.
 *
 * <p>Collection is active only when the server grants the Agentic Analysis entitlement, which needs a LicenseSpring
 * license, and when the scan does not disable it with {@value #CONTEXT_COLLECTION_PROPERTY}. That scanner property
 * defaults to {@code true}. Every scan here sets it to {@code false}, except the JS/TS pull request cases that test
 * collection. So the same server covers the analysis with and without collection.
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
 */
class PRAnalysisTest {

  // This test intentionally does not reuse OrchestratorStarter.ORCHESTRATOR.
  // It needs a dedicated SonarQube instance with PR-specific plugins and profiles,
  // and we do not want that extra configuration to leak into the rest of the suite.
  private static Orchestrator orchestrator;

  // Temporary: SonarQube Server 2026.5.6 (LATEST_RELEASE) rejects the LicenseSpring staging license with "The license
  // is not correct for this edition", while 2026.6 and 2027.1 activate it. Replace with sonar.runtimeVersion before
  // merging.
  private static final String SONARQUBE_VERSION = "DEV[2026.6]";

  // Scanner property that turns SQAA context collection on or off for one scan
  private static final String CONTEXT_COLLECTION_PROPERTY = "sonar.vortex.collection.enabled";

  // Logged by the scanner engine, not by SonarJS, when a scan sets CONTEXT_COLLECTION_PROPERTY to false
  private static final String CONTEXT_COLLECTION_DISABLED =
    "A3S context collection disabled via " + CONTEXT_COLLECTION_PROPERTY;

  // Logged by the scanner engine, not by SonarJS, when the server rejects the context upload
  private static final String CONTEXT_PUBLISH_FAILURE = "Failed to publish context";

  // Prefix of the directory where WebSensor records the SQAA context (filesystem snapshot and program metadata)
  private static final String FILESYSTEM_CACHE_DIR_PREFIX = "sonarjs-filesystem-cache-";
  private static final String FILESYSTEM_SNAPSHOT = "archive.pb.gz";
  private static final String PROGRAM_METADATA = "analysis-metadata.pb.gz";

  // SonarQube Server supports FILESYSTEM agentic storage on Linux and macOS only: Windows requires S3
  private static final boolean SERVER_STORES_CONTEXT = OS.current() != OS.WINDOWS;

  // Kind and item IDs under which WebSensor publishes the SQAA context (see FilesystemCacheContext)
  private static final String CONTEXT_KIND = "javascript";
  private static final String FILESYSTEM_SNAPSHOT_ITEM_ID = "filesystem-cache";
  private static final String PROGRAM_METADATA_ITEM_ID = "analysis-metadata";

  // Where the server stores the SQAA context items uploaded by the scanner
  @TempDir
  static Path agenticStorageDir;

  // Holds the instance secret the server derives the key of the signed private SQAA context API from
  @TempDir
  static Path agenticSecretDir;

  private static SqaaContextVerifier contextVerifier;

  @TempDir
  private Path gitBaseDir;

  @ParameterizedTest(name = "{0}, SQAA context collection enabled: {1}")
  @CsvSource({ "js, false", "js, true", "ts, false", "ts, true" })
  void should_analyse_js_ts_pull_requests(String language, boolean collectionEnabled) {
    var testProject = TestProject.fromName(language);
    // One project per case, so that the analyses with and without collection share no server-side state
    var projectKey = testProject.getProjectKey() + (collectionEnabled ? "-collection" : "");
    var projectPath = gitBaseDir.resolve(projectKey).toAbsolutePath();

    OrchestratorStarter.setProfiles(
      orchestrator,
      projectKey,
      Map.of(testProject.getProfileName(), testProject.getLanguage())
    );

    try (var gitExecutor = testProject.createIn(projectPath)) {
      gitExecutor.execute(git -> git.checkout().setName(Main.BRANCH));
      var mainWorkDir = scannerWorkDir(projectPath, Main.BRANCH);
      var mainBuildResult = scanWith(
        withContextCollection(
          getMasterScannerIn(projectPath, projectKey),
          collectionEnabled,
          mainWorkDir
        )
      );
      assertContextCollection(
        mainBuildResult,
        mainWorkDir,
        collectionEnabled,
        projectKey,
        Main.BRANCH,
        projectPath
      );
      assertMainBranchAnalysis(orchestrator, mainBuildResult, projectKey, language);

      gitExecutor.execute(git -> git.checkout().setName(PR.BRANCH));
      var prWorkDir = scannerWorkDir(projectPath, PR.BRANCH);
      var prBuildResult = scanWith(
        withContextCollection(
          getBranchScannerIn(projectPath, projectKey),
          collectionEnabled,
          prWorkDir
        )
      );
      // The server registers a pull request analysis under the pull request key
      assertContextCollection(
        prBuildResult,
        prWorkDir,
        collectionEnabled,
        projectKey,
        PR.BRANCH,
        projectPath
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

  private static SonarScanner withContextCollection(
    SonarScanner scanner,
    boolean enabled,
    Path workDir
  ) {
    return scanner
      .setProperty(CONTEXT_COLLECTION_PROPERTY, Boolean.toString(enabled))
      .setProperty("sonar.working.directory", workDir.toString());
  }

  private static void assertContextCollection(
    BuildResult buildResult,
    Path workDir,
    boolean enabled,
    String projectKey,
    String branchName,
    Path projectDir
  ) {
    if (enabled) {
      assertContextRegistered(
        buildResult,
        assertContextRecorded(buildResult, workDir),
        projectKey,
        branchName,
        projectDir
      );
    } else {
      assertContextNotRecorded(buildResult, workDir);
    }
  }

  /**
   * Fails when SQAA context collection is inactive, instead of letting the cache assertions pass on the
   * non-recording code path.
   *
   * @return the directory that holds the recorded filesystem snapshot and program metadata
   */
  private static Path assertContextRecorded(BuildResult buildResult, Path workDir) {
    BuildResultAssert.assertThat(buildResult)
      .doesNotLog(CONTEXT_COLLECTION_DISABLED)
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
  private static void assertContextNotRecorded(BuildResult buildResult, Path workDir) {
    BuildResultAssert.assertThat(buildResult).logsAtLeastOnce(CONTEXT_COLLECTION_DISABLED);
    assertThat(listContextDirs(workDir))
      .as("SQAA context recorded although %s is false", CONTEXT_COLLECTION_PROPERTY)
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
  private static void assertContextRegistered(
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
      .doesNotLog(CONTEXT_PUBLISH_FAILURE);

    contextVerifier.assertContextRegistered(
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

  /**
   * Cache use and issues of the first analysis of the main branch, the same with and without SQAA context collection.
   */
  private static void assertMainBranchAnalysis(
    Orchestrator orchestrator,
    BuildResult buildResult,
    String projectKey,
    String language
  ) {
    var indexFile = "index." + language;
    var helloFile = "hello." + language;
    BuildResultAssert.assertThat(buildResult)
      .withProjectKey(projectKey)
      .logsAtLeastOnce(
        "DEBUG: Analysis of unchanged files will not be skipped (current analysis requires all files to be analyzed)"
      )
      .cacheFileStrategy("WRITE_ONLY")
      .withReason("current analysis requires all files to be analyzed")
      .forFiles(indexFile, helloFile)
      .withCachedFilesCounts(1, 1)
      .isUsed()
      .logsTimes(Main.ANALYZER_REPORTED_ISSUES, "DEBUG: Saving issue for rule S1116")
      .logsOnce(
        "INFO: Hit the cache for 0 out of 2",
        "Miss the cache for 2 out of 2: ANALYSIS_MODE_INELIGIBLE [2/2]",
        "Accepted file: " + helloFile,
        "Accepted file: " + indexFile,
        "Processing file " + helloFile,
        "Processing file " + indexFile
      );
    assertThat(getIssues(orchestrator, projectKey, Main.BRANCH, null))
      .hasSize(1)
      .extracting(Issues.Issue::getComponent)
      .contains(projectKey + ":" + indexFile);
  }

  /**
   * Cache use and issues of the pull request analysis that changes {@code hello.<language>}, the same with and without
   * SQAA context collection.
   */
  private static void assertPullRequestAnalysis(
    Orchestrator orchestrator,
    BuildResult buildResult,
    String projectKey,
    String language
  ) {
    var indexFile = "index." + language;
    var helloFile = "hello." + language;
    BuildResultAssert.assertThat(buildResult)
      .withProjectKey(projectKey)
      .logsAtLeastOnce(
        "DEBUG: Files which didn't change will only be analyzed for architecture rules, other rules will not be executed"
      )
      .cacheFileStrategy("READ_AND_WRITE")
      .forFiles(indexFile)
      .withCachedFilesCounts(1)
      .isUsed()
      .cacheFileStrategy("WRITE_ONLY")
      .withReason("the current file is changed")
      .forFiles(helloFile)
      .withCachedFilesCounts(1)
      .isUsed()
      .logsTimes(PR.ANALYZER_REPORTED_ISSUES, "DEBUG: Saving issue for rule S1116")
      .logsOnce(
        "INFO: Hit the cache for 1 out of 2",
        "INFO: Miss the cache for 1 out of 2: FILE_CHANGED [1/2]",
        "Accepted file: " + helloFile,
        "Accepted file: " + indexFile,
        "Processing file " + helloFile,
        "Processing file " + indexFile
      );
    assertThat(getIssues(orchestrator, projectKey, null, PR.BRANCH))
      .hasSize(1)
      .extracting(Issues.Issue::getComponent)
      .contains(projectKey + ":" + helloFile);
  }

  @ParameterizedTest
  @ValueSource(strings = { "cpd-js", "cpd-ts" })
  void should_generate_cpds(String name) {
    var testProject = TestProject.fromName(name);
    var language = testProject.getLanguage();
    var projectKey = testProject.getProjectKey();
    var projectPath = gitBaseDir.resolve(projectKey).toAbsolutePath();

    OrchestratorStarter.setProfiles(
      orchestrator,
      projectKey,
      Map.of(testProject.getProfileName(), language)
    );

    try (var gitExecutor = testProject.createIn(projectPath)) {
      gitExecutor.execute(git -> git.checkout().setName(Main.BRANCH));
      scanWith(getMasterScannerIn(projectPath, projectKey));

      MeasuresAssert.assertThat(getMeasures(projectKey + ":file1." + language, Main.BRANCH, null))
        .has("duplicated_lines", 30.0d)
        .has("duplicated_blocks", 1.0d)
        .has("duplicated_files", 1.0d)
        .has("duplicated_lines_density", 93.8d);

      MeasuresAssert.assertThat(getMeasures(projectKey + ":file2." + language, Main.BRANCH, null))
        .has("duplicated_lines", 30.0d)
        .has("duplicated_blocks", 1.0d)
        .has("duplicated_files", 1.0d)
        .has("duplicated_lines_density", 88.2d);

      MeasuresAssert.assertThat(getMeasures(projectKey, Main.BRANCH, null))
        .has("duplicated_lines", 60.0d)
        .has("duplicated_blocks", 2.0d)
        .has("duplicated_files", 2.0d)
        .has("duplicated_lines_density", 90.9d);

      gitExecutor.execute(git -> git.checkout().setName(PR.BRANCH));
      BuildResultAssert.assertThat(scanWith(getBranchScannerIn(projectPath, projectKey))).logsTimes(
        2,
        "DEBUG: Processing cache analysis of file"
      );

      MeasuresAssert.assertThat(getMeasures(projectKey + ":file3." + language, null, PR.BRANCH))
        .has("duplicated_lines", 31.0d)
        .has("duplicated_blocks", 2.0d)
        .has("duplicated_files", 1.0d)
        .has("duplicated_lines_density", 96.9d);

      MeasuresAssert.assertThat(getMeasures(projectKey, null, PR.BRANCH))
        .has("duplicated_lines", 92.0d)
        .has("duplicated_blocks", 5.0d)
        .has("duplicated_files", 3.0d)
        .has("duplicated_lines_density", 93.9d);
    }
  }

  private static Measures getMeasures(String componentKey, String branch, String pullRequest) {
    return new Measures(orchestrator, componentKey, branch, pullRequest);
  }

  @BeforeAll
  static void startOrchestrator() {
    var signingSecretFile = A3SContextsClient.newSigningSecretFile(agenticSecretDir);
    var builder = OrchestratorExtension.builderEnv()
      .useDefaultAdminCredentialsForBuilds(true)
      .setSonarVersion(SONARQUBE_VERSION)
      // The shared suite orchestrator may already be running on the default web port.
      // Reserve a dedicated port for this private instance to avoid test order dependent clashes.
      .setServerProperty("sonar.web.port", Integer.toString(TestUtils.findOpenPort()))
      // AI CodeFix is not exercised by PR analysis ITs and only adds unrelated server warnings in
      // ephemeral test instances without a configured fix-suggestion backend.
      .setServerProperty("sonar.ai.codefix.hidden", "true")
      .addPlugin(JAVASCRIPT_PLUGIN_LOCATION)
      .addPlugin(
        FileLocation.byWildcardMavenFilename(
          new File("../plugins/consumer-plugin/target"),
          "consumer-plugin-*.jar"
        )
      )
      // SQAA context collection needs the Agentic Analysis entitlement, which only a LicenseSpring license gives.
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
      // Lets SqaaContextVerifier sign its calls to the private SQAA context API, as system-to-system callers do
      .setServerProperty(
        A3SContextsClient.SIGNING_SECRET_FILE_PROPERTY,
        signingSecretFile.toAbsolutePath().toString()
      )
      // The Armor plugin has its own version numbers, so the pinned server version does not apply to it. Use
      // sonar.runtimeVersion again once the server version pin is removed.
      .addPlugin(MavenLocation.of("com.sonarsource.armor", "sonar-jasmin-plugin", "LATEST_RELEASE"))
      .addPlugin(
        MavenLocation.of("org.sonarsource.config", "sonar-config-plugin", "LATEST_RELEASE")
      );

    for (var projectTestCase : TestProject.values()) {
      builder.restoreProfileAtStartup(FileLocation.ofClasspath(projectTestCase.getProfileFile()));
    }

    orchestrator = builder.build();
    // Installation of the SQ server in orchestrator is not thread-safe, so we need to synchronize
    synchronized (OrchestratorStarter.class) {
      orchestrator.start();
    }
    contextVerifier = new SqaaContextVerifier(orchestrator, signingSecretFile, agenticStorageDir);
  }

  @AfterAll
  public static void stopOrchestrator() {
    orchestrator.stop();
  }

  private static SonarScanner getMasterScannerIn(Path projectDir, String projectKey) {
    return getScanner(projectDir, projectKey).setProperty("sonar.branch.name", Main.BRANCH);
  }

  private static SonarScanner getBranchScannerIn(Path projectDir, String projectKey) {
    return getScanner(projectDir, projectKey)
      .setProperty("sonar.pullrequest.key", PR.BRANCH)
      .setProperty("sonar.pullrequest.branch", PR.BRANCH)
      .setProperty("sonar.pullrequest.base", Main.BRANCH);
  }

  private static SonarScanner getScanner(Path projectDir, String projectKey) {
    return (
      getSonarScanner()
        .setProjectKey(projectKey)
        .setSourceEncoding("UTF-8")
        .setDebugLogs(true)
        .setSourceDirs(".")
        .setProjectDir(projectDir.toFile())
        .setProperty("sonar.scm.provider", "git")
        .setProperty("sonar.scm.disabled", "false")
        .setProperty("sonar.internal.analysis.failFast", "true")
        // The server grants SQAA context collection, so scans opt in explicitly, see withContextCollection
        .setProperty(CONTEXT_COLLECTION_PROPERTY, "false")
    );
  }

  private static BuildResult scanWith(SonarScanner scanner) {
    var result = orchestrator.executeBuild(scanner);
    assertThat(result.isSuccess()).isTrue();
    return result;
  }

  enum TestProject {
    JS("js", "js"),
    TS("ts", "ts"),
    YAML("yaml", "js"),
    CPD_JS("cpd-js", "js"),
    CPD_TS("cpd-ts", "ts");

    private final String name;
    private final String language;

    TestProject(String name, String language) {
      this.name = name;
      this.language = language;
    }

    static TestProject fromName(String name) {
      for (var value : values()) {
        if (value.name.equals(name)) {
          return value;
        }
      }
      throw new NoSuchElementException();
    }

    String getLanguage() {
      return language;
    }

    String getProjectKey() {
      return "pr-analysis-" + name;
    }

    String getProfileName() {
      return getProjectKey() + "-profile";
    }

    String getProfileFile() {
      return "/" + getProjectKey() + ".xml";
    }

    GitExecutor createIn(Path projectDir) {
      var mainProjectDir = TestUtils.projectDir(getProjectKey() + "-main");
      var branchProjectDir = TestUtils.projectDir(getProjectKey() + "-branch");
      var executor = new GitExecutor(projectDir);

      TestUtils.copyFiles(projectDir, mainProjectDir.toPath());
      executor.execute(git -> git.add().addFilepattern("."));
      executor.execute(git -> git.commit().setMessage("Create project"));

      executor.execute(git -> git.checkout().setCreateBranch(true).setName(PR.BRANCH));
      TestUtils.copyFiles(projectDir, branchProjectDir.toPath());
      executor.execute(git -> git.add().addFilepattern("."));
      executor.execute(git -> git.commit().setMessage("Refactor"));
      executor.execute(git -> git.checkout().setName(Main.BRANCH));

      return executor;
    }
  }

  static class GitExecutor implements AutoCloseable {

    private final Git git;

    GitExecutor(Path root) {
      try {
        git = Git.init()
          .setDirectory(Files.createDirectories(root).toFile())
          .setInitialBranch(Main.BRANCH)
          .call();
      } catch (IOException | GitAPIException e) {
        throw new RuntimeException(e);
      }
    }

    <T> void execute(Function<Git, Callable<T>> f) {
      try {
        f.apply(git).call();
      } catch (Exception e) {
        throw new RuntimeException(e);
      }
    }

    public void close() {
      git.close();
    }
  }

  static class Main {

    static final String BRANCH = "main";
    static final int ANALYZER_REPORTED_ISSUES = 1;
  }

  static class PR {

    static final String BRANCH = "pr";
    static final int ANALYZER_REPORTED_ISSUES = 1;
  }
}
