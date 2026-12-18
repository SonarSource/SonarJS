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
import com.sonar.javascript.it.plugin.sqaa.SqaaAnalyses;
import com.sonar.javascript.it.plugin.sqaa.SqaaAnalyzer;
import com.sonar.javascript.it.plugin.sqaa.SqaaContextCollection;
import com.sonar.javascript.it.plugin.sqaa.SqaaServerSetup;
import com.sonar.orchestrator.Orchestrator;
import com.sonar.orchestrator.build.BuildResult;
import com.sonar.orchestrator.build.SonarScanner;
import com.sonar.orchestrator.junit5.OrchestratorExtension;
import com.sonar.orchestrator.locator.FileLocation;
import com.sonar.orchestrator.locator.MavenLocation;
import java.io.File;
import java.io.IOException;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.concurrent.Callable;
import java.util.function.Function;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.sonarqube.ws.Issues;

class PRAnalysisTest {

  // This test intentionally does not reuse OrchestratorStarter.ORCHESTRATOR.
  // It needs a dedicated SonarQube instance with PR-specific plugins and profiles,
  // and we do not want that extra configuration to leak into the rest of the suite.
  private static Orchestrator orchestrator;

  // Where the server stores the SQAA context items uploaded by the scanner
  @TempDir
  static Path agenticStorageDir;

  // Holds the instance secret the server derives the key of the signed private SQAA context API from
  @TempDir
  static Path agenticSecretDir;

  private static SqaaContextCollection contextCollection;

  // Where the SQAA analyzer runs, when the sqaa-analyzer Maven profile provides its jar (JS-3143)
  @TempDir
  static Path sqaaAnalyzerDir;

  // Null when the sqaa-analyzer Maven profile is not active
  private static SqaaAnalyzer sqaaAnalyzer;
  private static SqaaAnalyses sqaaAnalyses;

  // Logged by WebSensor when it cannot use the restored context and analyzes the sources only
  private static final String NO_CONTEXT_FALLBACK = "using no-context analysis";

  // "await" should only be used with promises: needs the type of a value declared in another file
  private static final String CONTEXT_DEPENDENT_RULE = "S4123";
  // Extra semicolon: needs no context
  private static final String CONTEXT_FREE_RULE = "S1116";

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
      var mainScan = contextCollection.prepareScan(
        getMasterScannerIn(projectPath, projectKey),
        collectionEnabled,
        projectKey,
        Main.BRANCH,
        projectPath
      );
      var mainBuildResult = scanWith(mainScan.scanner());
      mainScan.assertCollection(mainBuildResult);
      assertMainBranchAnalysis(orchestrator, mainBuildResult, projectKey, language);

      gitExecutor.execute(git -> git.checkout().setName(PR.BRANCH));
      // The server registers a pull request analysis under the pull request key
      var prScan = contextCollection.prepareScan(
        getBranchScannerIn(projectPath, projectKey),
        collectionEnabled,
        projectKey,
        PR.BRANCH,
        projectPath
      );
      var prBuildResult = scanWith(prScan.scanner());
      prScan.assertCollection(prBuildResult);
      assertPullRequestAnalysis(orchestrator, prBuildResult, projectKey, language);
    }
  }

  /**
   * Smoke test of the SQAA flow (JS-3143): the main branch is analyzed with collection, then an agentic analysis of one
   * of its files goes through the server to the SQAA analyzer, which runs the build under test. It checks that the
   * analysis succeeds and raises the expected issue. It does not prove that the recorded context was used: S1116 also
   * fires in a source-only analysis. {@link #shouldUseTypesFromTheRecordedContextInSqaa} proves it.
   */
  @ParameterizedTest(name = "{0}")
  @ValueSource(strings = { "js", "ts" })
  @EnabledIfSystemProperty(named = SqaaAnalyzer.JAR_PROPERTY, matches = ".+")
  void shouldRunAgenticAnalysesInSqaa(String language) throws IOException {
    var testProject = TestProject.fromName(language);
    var projectKey = testProject.getProjectKey() + "-sqaa";
    var projectPath = gitBaseDir.resolve(projectKey).toAbsolutePath();
    OrchestratorStarter.setProfiles(
      orchestrator,
      projectKey,
      Map.of(testProject.getProfileName(), testProject.getLanguage())
    );

    try (var gitExecutor = testProject.createIn(projectPath)) {
      gitExecutor.execute(git -> git.checkout().setName(Main.BRANCH));
      var mainScan = contextCollection.prepareScan(
        getMasterScannerIn(projectPath, projectKey),
        true,
        projectKey,
        Main.BRANCH,
        projectPath
      );
      mainScan.assertCollection(scanWith(mainScan.scanner()));

      // The file the main branch analysis raises the S1116 issue on
      var indexFile = "index." + language;
      // Only what the analyzer logs for this analysis: the log accumulates across the test cases
      var logStart = sqaaAnalyzer.logLength();
      var analysis = sqaaAnalyses.analyze(
        projectKey,
        Main.BRANCH,
        indexFile,
        Files.readString(projectPath.resolve(indexFile))
      );

      assertThat(analysis.status()).as("agentic analysis: %s", analysis.rawBody()).isEqualTo(201);
      assertThat(analysis.errors()).as("agentic analysis errors").isEmpty();
      assertThat(analysis.ruleKeys())
        .as("rules of the issues raised by the replay on %s", indexFile)
        .anyMatch(rule -> isRule(rule, CONTEXT_FREE_RULE));
      assertThat(sqaaAnalyzer.logSince(logStart))
        .as("SQAA analyzer log of this analysis: no fallback to a no-context analysis")
        .doesNotContain(NO_CONTEXT_FALLBACK);
    }
  }

  /**
   * The SQAA replay analyzes the submitted content with the recorded context. The recorded {@code index.ts} raises no
   * issue. The agentic analysis submits an edit of it, and only of it: the edit awaits a value declared in
   * {@code answer.ts}, which S4123 only reports when it knows that the value is not a promise, and adds an extra
   * semicolon, which S1116 reports without any context.
   *
   * <ul>
   *   <li>With the recorded context, S1116 and S4123 show that SQAA analyzed the edit, not the recorded copy, and took
   *   the type of {@code answer} from the recorded dependency.</li>
   *   <li>A project without a recorded context is the control: S1116 shows that the edit was analyzed, and S4123 does
   *   not report because the type of {@code answer} is unknown.</li>
   * </ul>
   */
  @Test
  @EnabledIfSystemProperty(named = SqaaAnalyzer.JAR_PROPERTY, matches = ".+")
  void shouldUseTypesFromTheRecordedContextInSqaa() throws IOException {
    var testProject = TestProject.SQAA_TS;
    var projectKey = testProject.getProjectKey();
    var noContextProjectKey = projectKey + "-no-context";
    var projectPath = gitBaseDir.resolve(projectKey).toAbsolutePath();
    var profiles = Map.of(testProject.getProfileName(), testProject.getLanguage());
    OrchestratorStarter.setProfiles(orchestrator, projectKey, profiles);
    // Provisioned only: never analyzed, so it has no recorded context
    OrchestratorStarter.setProfiles(orchestrator, noContextProjectKey, profiles);

    try (var gitExecutor = testProject.createIn(projectPath)) {
      gitExecutor.execute(git -> git.checkout().setName(Main.BRANCH));
      var mainScan = contextCollection.prepareScan(
        getMasterScannerIn(projectPath, projectKey),
        true,
        projectKey,
        Main.BRANCH,
        projectPath
      );
      mainScan.assertCollection(scanWith(mainScan.scanner()));
      // The recorded file raises neither rule, so only the submitted edit can raise them
      assertThat(getIssues(orchestrator, projectKey, Main.BRANCH, null))
        .extracting(Issues.Issue::getRule)
        .as("issues of the CI analysis")
        .doesNotContain("typescript:" + CONTEXT_DEPENDENT_RULE, "typescript:" + CONTEXT_FREE_RULE);

      var recorded = Files.readString(projectPath.resolve("index.ts"));
      var edit = recorded.replace("return answer;", "return await answer;;");
      assertThat(edit).as("edit of index.ts").isNotEqualTo(recorded);
      var withContext = sqaaAnalyses.analyze(projectKey, Main.BRANCH, "index.ts", edit);
      var withoutContext = sqaaAnalyses.analyze(noContextProjectKey, Main.BRANCH, "index.ts", edit);

      assertThat(withContext.status())
        .as("agentic analysis: %s", withContext.rawBody())
        .isEqualTo(201);
      assertThat(withContext.errors()).as("agentic analysis errors").isEmpty();
      assertThat(withContext.ruleKeys())
        .as("rules raised with the recorded context: %s", withContext.rawBody())
        // S1116: the submitted edit was analyzed, not the recorded copy
        .anyMatch(rule -> isRule(rule, CONTEXT_FREE_RULE))
        // S4123: the type of answer came from the recorded dependency
        .anyMatch(rule -> isRule(rule, CONTEXT_DEPENDENT_RULE));
      assertThat(withoutContext.status())
        .as("agentic analysis without context: %s", withoutContext.rawBody())
        .isEqualTo(201);
      // A 201 response can carry an analysis error and no issues: the control must be a successful analysis
      assertThat(withoutContext.errors()).as("agentic analysis errors without context").isEmpty();
      assertThat(withoutContext.ruleKeys())
        .as("rules raised without a recorded context: %s", withoutContext.rawBody())
        // S1116 needs no context: the submitted edit was analyzed
        .anyMatch(rule -> isRule(rule, CONTEXT_FREE_RULE))
        // S4123 needs the type of answer, which is unknown without the recorded context
        .noneMatch(rule -> isRule(rule, CONTEXT_DEPENDENT_RULE));
    }
  }

  private static boolean isRule(String ruleKey, String rule) {
    return ruleKey.equals(rule) || ruleKey.endsWith(":" + rule);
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
    var serverSetup = new SqaaServerSetup(agenticStorageDir, agenticSecretDir);
    sqaaAnalyzer = SqaaAnalyzer.fromSystemProperty(sqaaAnalyzerDir).orElse(null);
    if (sqaaAnalyzer != null) {
      serverSetup.forwardAnalysesTo(sqaaAnalyzer);
    }
    var version = System.getProperty("sonar.runtimeVersion", "LATEST_RELEASE");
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
      .addPlugin(MavenLocation.of("com.sonarsource.armor", "sonar-jasmin-plugin", version))
      .addPlugin(
        MavenLocation.of("org.sonarsource.config", "sonar-config-plugin", "LATEST_RELEASE")
      );
    // Edition, license, context storage and signing secret for SQAA context collection
    serverSetup.configure(builder);

    for (var projectTestCase : TestProject.values()) {
      builder.restoreProfileAtStartup(FileLocation.ofClasspath(projectTestCase.getProfileFile()));
    }

    orchestrator = builder.build();
    // Installation of the SQ server in orchestrator is not thread-safe, so we need to synchronize
    synchronized (OrchestratorStarter.class) {
      orchestrator.start();
    }
    contextCollection = serverSetup.connect(orchestrator);
    if (sqaaAnalyzer != null) {
      sqaaAnalyses = serverSetup.startAnalyzer(orchestrator, pluginPackage());
    }
  }

  @AfterAll
  public static void stopOrchestrator() {
    if (sqaaAnalyzer != null) {
      sqaaAnalyzer.close();
    }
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
    var scanner = getSonarScanner()
      .setProjectKey(projectKey)
      .setSourceEncoding("UTF-8")
      .setDebugLogs(true)
      .setSourceDirs(".")
      .setProjectDir(projectDir.toFile())
      .setProperty("sonar.scm.provider", "git")
      .setProperty("sonar.scm.disabled", "false")
      .setProperty("sonar.internal.analysis.failFast", "true");
    // The server grants SQAA context collection, so scans opt in explicitly, see SqaaContextCollection.prepareScan
    return SqaaContextCollection.withCollectionDisabled(scanner);
  }

  /** The plugin under test as the server installs it: the plugin jar, or the plugin ZIP on DEV servers. */
  private static Path pluginPackage() {
    try {
      return Path.of(JAVASCRIPT_PLUGIN_LOCATION.getURL().toURI());
    } catch (URISyntaxException e) {
      throw new IllegalStateException(e);
    }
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
    CPD_TS("cpd-ts", "ts"),
    SQAA_TS("sqaa-ts", "ts");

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
