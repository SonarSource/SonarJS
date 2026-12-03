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
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.sonarqube.ws.Issues;

class PRAnalysisTest {

  // This test intentionally does not reuse OrchestratorStarter.ORCHESTRATOR.
  // It needs a dedicated SonarQube instance with PR-specific plugins and profiles,
  // and we do not want that extra configuration to leak into the rest of the suite.
  private static Orchestrator orchestrator;

  // Prefix of the directory where WebSensor records the SQAA context (filesystem snapshot and program metadata)
  private static final String FILESYSTEM_CACHE_DIR_PREFIX = "sonarjs-filesystem-cache-";

  // Where the server stores the SQAA context items uploaded by the scanner
  @TempDir
  static Path agenticStorageDir;

  @TempDir
  private Path gitBaseDir;

  @ParameterizedTest
  @ValueSource(strings = { "js", "ts" })
  void should_analyse_js_ts_pull_requests(String language) {
    var testProject = TestProject.fromName(language);
    var projectKey = testProject.getProjectKey();
    var projectPath = gitBaseDir.resolve(projectKey).toAbsolutePath();

    OrchestratorStarter.setProfiles(
      orchestrator,
      projectKey,
      Map.of(testProject.getProfileName(), testProject.getLanguage())
    );

    try (var gitExecutor = testProject.createIn(projectPath)) {
      var indexFile = "index." + language;
      var helloFile = "hello." + language;

      gitExecutor.execute(git -> git.checkout().setName(Main.BRANCH));
      var mainWorkDir = scannerWorkDir(projectPath, Main.BRANCH);
      var buildResult = scanWith(
        getMasterScannerIn(projectPath, projectKey).setProperty(
          "sonar.working.directory",
          mainWorkDir.toString()
        )
      );
      assertSqaaContextRecorded(buildResult, mainWorkDir);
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

      gitExecutor.execute(git -> git.checkout().setName(PR.BRANCH));
      var prWorkDir = scannerWorkDir(projectPath, PR.BRANCH);
      var prBuildResult = scanWith(
        getBranchScannerIn(projectPath, projectKey).setProperty(
          "sonar.working.directory",
          prWorkDir.toString()
        )
      );
      assertSqaaContextRecorded(prBuildResult, prWorkDir);
      BuildResultAssert.assertThat(prBuildResult)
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

  /**
   * A dedicated working directory per analysis, outside the project sources, so that the context files of one
   * analysis can never be taken for those of the next one.
   */
  private static Path scannerWorkDir(Path projectDir, String analysis) {
    return projectDir.resolveSibling(projectDir.getFileName() + "-scannerwork-" + analysis);
  }

  /**
   * Fails when SQAA context collection is inactive, instead of letting the cache assertions pass on the
   * non-recording code path. Collection is active only when the server grants Agentic Analysis, which needs
   * the LicenseSpring license activated at startup.
   */
  private static void assertSqaaContextRecorded(BuildResult buildResult, Path workDir) {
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
    assertThat(contextDir.resolve("archive.pb.gz")).as("filesystem snapshot").isNotEmptyFile();
    assertThat(contextDir.resolve("analysis-metadata.pb.gz"))
      .as("program metadata")
      .isNotEmptyFile();
  }

  private static Measures getMeasures(String componentKey, String branch, String pullRequest) {
    return new Measures(orchestrator, componentKey, branch, pullRequest);
  }

  @BeforeAll
  static void startOrchestrator() {
    // Fixed, whatever sonar.runtimeVersion says: SonarQube Server 2026.5.6 (LATEST_RELEASE) rejects the
    // LicenseSpring staging license with "The license is not correct for this edition", while 2027.1 activates it.
    // DEV[2026.6] checks whether the next release activates it too.
    var version = "DEV[2026.6]";
    var builder = OrchestratorExtension.builderEnv()
      .useDefaultAdminCredentialsForBuilds(true)
      .setSonarVersion(version)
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
      // The Armor plugin has its own version numbers, so the server's series alias does not apply to it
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
    return getSonarScanner()
      .setProjectKey(projectKey)
      .setSourceEncoding("UTF-8")
      .setDebugLogs(true)
      .setSourceDirs(".")
      .setProjectDir(projectDir.toFile())
      .setProperty("sonar.scm.provider", "git")
      .setProperty("sonar.scm.disabled", "false")
      .setProperty("sonar.internal.analysis.failFast", "true");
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
