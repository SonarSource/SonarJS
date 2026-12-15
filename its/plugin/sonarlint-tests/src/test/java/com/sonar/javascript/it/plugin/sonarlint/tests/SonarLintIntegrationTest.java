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
package com.sonar.javascript.it.plugin.sonarlint.tests;

import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathMatching;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.sonarsource.sonarlint.core.rpc.protocol.backend.initialize.BackendCapability.FULL_SYNCHRONIZATION;
import static org.sonarsource.sonarlint.core.rpc.protocol.backend.initialize.BackendCapability.PROJECT_SYNCHRONIZATION;

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.junit.jupiter.api.io.TempDir;
import org.sonarsource.sonarlint.core.SonarQubeClientManager;
import org.sonarsource.sonarlint.core.analysis.AnalysisSchedulerCache;
import org.sonarsource.sonarlint.core.analysis.BackendModuleFileSystem;
import org.sonarsource.sonarlint.core.analysis.SchedulerResetConfiguration;
import org.sonarsource.sonarlint.core.analysis.api.AnalysisSchedulerConfiguration;
import org.sonarsource.sonarlint.core.commons.log.LogOutput;
import org.sonarsource.sonarlint.core.commons.log.SonarLintLogger;
import org.sonarsource.sonarlint.core.fs.ClientFileSystemService;
import org.sonarsource.sonarlint.core.plugin.PluginsService;
import org.sonarsource.sonarlint.core.plugin.resources.ConnectedResourceFetcher;
import org.sonarsource.sonarlint.core.rpc.protocol.backend.file.DidCloseFileParams;
import org.sonarsource.sonarlint.core.rpc.protocol.backend.file.DidOpenFileParams;
import org.sonarsource.sonarlint.core.rpc.protocol.backend.file.DidUpdateFileSystemParams;
import org.sonarsource.sonarlint.core.rpc.protocol.client.issue.QuickFixDto;
import org.sonarsource.sonarlint.core.rpc.protocol.client.issue.RaisedIssueDto;
import org.sonarsource.sonarlint.core.rpc.protocol.common.ClientFileDto;
import org.sonarsource.sonarlint.core.rpc.protocol.common.Language;
import org.sonarsource.sonarlint.core.rpc.protocol.common.TextRangeDto;
import org.sonarsource.sonarlint.core.storage.StorageService;
import org.sonarsource.sonarlint.core.test.utils.SonarLintBackendFixture;
import org.sonarsource.sonarlint.core.test.utils.SonarLintTestRpcServer;
import org.sonarsource.sonarlint.core.test.utils.junit5.SonarLintTest;
import org.sonarsource.sonarlint.core.test.utils.junit5.SonarLintTestHarness;
import org.sonarsource.sonarlint.core.test.utils.plugins.Plugin;
import org.sonarsource.sonarlint.core.test.utils.server.ServerFixture.AbstractServerBuilder.ServerPluginBuilder;

class SonarLintIntegrationTest {

  private static final String CONFIG_SCOPE_ID = "CONFIG_SCOPE_ID";
  private static final String CONNECTION_ID = "connection";
  private static final String PROJECT_KEY = "project";
  private static final String PLUGIN_KEY = "javascript";
  private static final String PLUGIN_HASH = "javascript-hash";
  private SonarLintBackendFixture.FakeSonarLintRpcClient client;
  private SonarLintTestRpcServer backend;

  @SonarLintTest
  void should_report_issues(SonarLintTestHarness harness, @TempDir Path baseDir) {
    var fileDTO = createFile(baseDir, "foo.ts", "x = true ? 42 : 42");
    initWithFiles(harness, baseDir, fileDTO);

    triggerAnalysisByFileOpened(fileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(1);
      assertThat(results.get(0).getRuleKey()).isEqualTo("typescript:S3923");
    });
    assertThat(client.getLogMessages()).doesNotContain(
      "The bridge server is up, no need to start."
    );

    triggerAnalysisByFileChanged(fileDTO, "x = true ? 42 : 43");

    assertResults(results -> {
      assertThat(results).isEmpty();
    });

    assertThat(client.getLogMessages()).contains("The bridge server is up, no need to start.");
    assertThat(
      client
        .getLogMessages()
        .stream()
        .anyMatch(s ->
          s.matches("Using Node\\.js executable .* from property sonar\\.nodejs\\.executable\\.")
        )
    ).isTrue();
  }

  @SonarLintTest
  void should_provision_node_in_connected_mode(
    SonarLintTestHarness harness,
    @TempDir Path baseDir,
    @TempDir Path workDir
  ) {
    var file = createFile(baseDir, "foo.ts", "x = true ? 42 : 42");
    var server = harness
      .newFakeSonarQubeServer("2025.1")
      .withProject(PROJECT_KEY, project ->
        project.withBranch("main").withFile("foo.ts").withQualityProfile("ts-profile")
      )
      .withQualityProfile("ts-profile", profile ->
        profile.withLanguage("ts").withActiveRule("typescript:S3923", rule -> rule)
      )
      .withPlugin(PLUGIN_KEY, SonarLintIntegrationTest::withNodeResources)
      .start();
    client = harness.newFakeClient().withInitialFs(CONFIG_SCOPE_ID, baseDir, List.of(file)).build();
    backend = harness
      .newBackend()
      .withExtraEnabledLanguagesInConnectedMode(Language.TS)
      .withSonarQubeConnection(CONNECTION_ID, server, storage ->
        storage.withPlugin(PLUGIN_KEY, TestUtils.JAVASCRIPT_PLUGIN_LOCATION, PLUGIN_HASH)
      )
      .withBoundConfigScope(CONFIG_SCOPE_ID, CONNECTION_ID, PROJECT_KEY)
      .withBackendCapability(FULL_SYNCHRONIZATION, PROJECT_SYNCHRONIZATION)
      .start(client);

    var home = workDir.resolve("sonar-home");
    configureNodeProvisioning(workDir, home);
    triggerAnalysisByFileOpened(file);

    assertResults(results ->
      assertThat(results).extracting(RaisedIssueDto::getRuleKey).containsExactly("typescript:S3923")
    );
    server
      .getMockServer()
      .verify(1, getRequestedFor(urlPathMatching("/static/javascript/[^/]+/version\\.txt")));
    server
      .getMockServer()
      .verify(1, getRequestedFor(urlPathMatching("/static/javascript/.*\\.xz")));
    assertThat(client.getLogMessages()).contains("Using embedded Node.js runtime.");
    assertThat(client.getLogMessages()).anyMatch(message ->
      message.startsWith("Using Node.js executable: '" + home.resolve("js/node-runtime"))
    );
  }

  private void configureNodeProvisioning(Path workDir, Path home) {
    var context = backend.getApplicationContext();
    var connection = context.getBean(StorageService.class).connection(CONNECTION_ID);
    // Core populates the resource list asynchronously during plugin synchronization.
    var storedPlugins = await()
      .atMost(20, TimeUnit.SECONDS)
      .until(
        connection.plugins()::getStoredPluginsByKey,
        plugins ->
          plugins.containsKey(PLUGIN_KEY) && !plugins.get(PLUGIN_KEY).getStaticResources().isEmpty()
      );
    var fetcher = new ConnectedResourceFetcher(
      CONNECTION_ID,
      storedPlugins,
      connection.staticResources(),
      context.getBean(SonarQubeClientManager.class)
    );
    var files = context.getBean(ClientFileSystemService.class);
    // Core requires host Node.js to load the plugin. Reset the scheduler without setNodeJs()
    // so the analyzer can fetch its own runtime after loading.
    var config = AnalysisSchedulerConfiguration.builder()
      .setWorkDir(workDir)
      .setClientPid(ProcessHandle.current().pid())
      .setFileSystemProvider(scope -> new BackendModuleFileSystem(files, scope))
      .setExtraProperties(Map.of("sonar.userHome", home.toString()))
      .setResourceFetcher(fetcher)
      .build();
    var output = new LogOutput() {
      @Override
      public void log(String message, Level level, String stacktrace) {
        // The RPC client captures the analysis logs. Only the scheduler setup needs a target.
      }
    };
    SonarLintLogger.get().runWithTarget(output, () -> {
      var scheduler = context
        .getBean(AnalysisSchedulerCache.class)
        .getOrCreateAnalysisScheduler(CONFIG_SCOPE_ID);
      var plugins = context.getBean(PluginsService.class).getPlugins(CONNECTION_ID).plugins();
      scheduler.reset(() -> new SchedulerResetConfiguration(config, plugins));
    });
  }

  private static ServerPluginBuilder withNodeResources(ServerPluginBuilder plugin) {
    plugin.withJarPath(TestUtils.JAVASCRIPT_PLUGIN_LOCATION).withHash(PLUGIN_HASH);
    var resources = Path.of("target/sonar-javascript-plugin/resources");
    if (!Files.isDirectory(resources)) {
      resources = Path.of(
        "../../../sonar-plugin/sonar-javascript-plugin-zip/target/downloads/runtimes"
      );
    }
    try (var files = Files.walk(resources)) {
      for (var file : files.filter(Files::isRegularFile).toList()) {
        var path = resources.relativize(file).toString().replace(File.separatorChar, '/');
        plugin.withStaticResource(path, Files.readAllBytes(file));
      }
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
    return plugin;
  }

  @SonarLintTest
  void should_analyze_vue(SonarLintTestHarness harness, @TempDir Path baseDir) {
    var fileDTO = createFile(
      baseDir,
      "foo.vue",
      """
      <script>
      if (cond) {
        foo();
      } else {
        foo();
      }
      </script>
            """
    );
    initWithFiles(harness, baseDir, fileDTO);

    triggerAnalysisByFileOpened(fileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(1);
      assertThat(results.get(0).getRuleKey()).isEqualTo("javascript:S3923");
    });
  }

  @SonarLintTest
  void should_analyze_js_and_vue_with_typed_rules(
    SonarLintTestHarness harness,
    @TempDir Path baseDir
  ) {
    var contents = "var xs = [\"a\", \"b\", \"c\", \"d\"];\ndelete xs[2];\n";
    var jsFileDTO = createFile(baseDir, "foo.js", contents);
    var vueFileDTO = createFile(baseDir, "foo.vue", "<script>" + contents + "</script>");
    initWithFiles(harness, baseDir, jsFileDTO, vueFileDTO);

    triggerAnalysisByFileOpened(vueFileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(2);
      assertThat(results.get(0).getRuleKey()).isEqualTo("javascript:S3504");
      assertThat(results.get(1).getRuleKey()).isEqualTo("javascript:S2870");
    });

    triggerAnalysisByFileOpened(jsFileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(2);
      assertThat(results.get(0).getRuleKey()).isEqualTo("javascript:S3504");
      assertThat(results.get(1).getRuleKey()).isEqualTo("javascript:S2870");
    });
  }

  @SonarLintTest
  void should_react_to_changes_in_tsconfigs(SonarLintTestHarness harness, @TempDir Path baseDir) {
    var jsFileDTO = createFile(
      baseDir,
      "foo.ts",
      "var xs = [\"a\", \"b\", \"c\", \"d\"];\ndelete xs[2];\n"
    );
    var tsconfigDTO = createFile(baseDir, "tsconfig.json", "{\"files\": [\"foo.ts\"]}");
    initWithFiles(harness, baseDir, jsFileDTO, tsconfigDTO);

    triggerAnalysisByFileOpened(jsFileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(2);
      assertThat(client.getLogMessages()).contains("Resetting the TsConfigCache");
      assertThat(client.getLogMessages()).anyMatch(log ->
        log.startsWith(
          "Using tsconfig " +
            tsconfigDTO.getFsPath().toFile().getAbsolutePath().replace('\\', '/') +
            " for " +
            jsFileDTO.getFsPath().toFile().getAbsolutePath().replace('\\', '/')
        )
      );
      assertThat(results.get(0).getRuleKey()).isEqualTo("typescript:S3504");
      assertThat(results.get(1).getRuleKey()).isEqualTo("typescript:S2870");
    });
    backend
      .getFileService()
      .didCloseFile(new DidCloseFileParams(CONFIG_SCOPE_ID, jsFileDTO.getUri()));
    client.clearLogs();

    triggerAnalysisByFileOpened(jsFileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(2);
      assertThat(client.getLogMessages()).doesNotContain("Resetting the TsConfigCache");
      assertThat(client.getLogMessages()).doesNotContain(
        "Using tsconfig " +
          tsconfigDTO.getFsPath().toFile().getAbsolutePath().replace('\\', '/') +
          "  for " +
          jsFileDTO.getFsPath().toFile().getAbsolutePath().replace('\\', '/')
      );
    });
    backend
      .getFileService()
      .didCloseFile(new DidCloseFileParams(CONFIG_SCOPE_ID, jsFileDTO.getUri()));
    client.clearLogs();

    // changed tsconfig to not contain the file
    triggerAnalysisByFileChanged(tsconfigDTO, "{\"files\": [\"another_foo.ts\"]}");

    assertResults(results -> {
      assertThat(client.getLogMessages()).contains(
        "Processing file event " +
          tsconfigDTO.getFsPath().toFile().getAbsolutePath().replace('\\', '/') +
          " with event MODIFIED"
      );
    });

    triggerAnalysisByFileOpened(jsFileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(2);
      assertThat(client.getLogMessages()).contains("Resetting the TsConfigCache");
      assertThat(client.getLogMessages()).anyMatch(log ->
        log.startsWith("No tsconfig found for files, using default options")
      );
      assertThat(results.get(0).getRuleKey()).isEqualTo("typescript:S3504");
      assertThat(results.get(1).getRuleKey()).isEqualTo("typescript:S2870");
    });
  }

  @SonarLintTest
  void should_analyze_css(SonarLintTestHarness harness, @TempDir Path baseDir) {
    var fileDTO = createFile(
      baseDir,
      "foo.css",
      """
      @import "foo.css";
      @import "foo.css";    /* S1128 | no-duplicate-at-import-rules */
      a {
        color: pink;;       /* S1116 | no-extra-semicolons */
      }
      a::pseudo {           /* S4660 | selector-pseudo-element-no-unknown */
        color: red;
      }
            """
    );
    initWithFiles(harness, baseDir, fileDTO);

    triggerAnalysisByFileOpened(fileDTO);

    assertResults(results -> {
      assertThat(results)
        .extracting(RaisedIssueDto::getRuleKey)
        .containsExactlyInAnyOrder("css:S1116", "css:S1128", "css:S4660");
    });
  }

  @SonarLintTest
  void should_apply_quick_fix(SonarLintTestHarness harness, @TempDir Path baseDir) {
    var fileDTO = createFile(baseDir, "foo.js", "this.foo = 1;");
    initWithFiles(harness, baseDir, fileDTO);

    triggerAnalysisByFileOpened(fileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(1);
      assertThat(results.get(0).getRuleKey()).isEqualTo("javascript:S2990");
      assertQuickFix(results.get(0).getQuickFixes().get(0), "Remove \"this\"", "foo", 1, 0, 1, 8);
    });
  }

  @SonarLintTest
  void should_apply_quick_fix_from_not_core_eslint_rule(
    SonarLintTestHarness harness,
    @TempDir Path baseDir
  ) {
    var fileDTO = createFile(baseDir, "foo.js", "for (;i < 0;) { foo(i); }");
    initWithFiles(harness, baseDir, fileDTO);

    triggerAnalysisByFileOpened(fileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(1);
      assertThat(results.get(0).getRuleKey()).isEqualTo("javascript:S1264");
      assertQuickFix(
        results.get(0).getQuickFixes().get(0),
        "Replace with 'while' loop",
        "while (i < 0)",
        1,
        0,
        1,
        13
      );
    });
  }

  @SonarLintTest
  void should_apply_quickfix_from_suggestions(SonarLintTestHarness harness, @TempDir Path baseDir) {
    var fileDTO = createFile(baseDir, "foo.js", "if (!5 instanceof number) f()");
    initWithFiles(harness, baseDir, fileDTO);

    triggerAnalysisByFileOpened(fileDTO);

    assertResults(results -> {
      assertThat(results).hasSize(1);
      assertThat(results.get(0).getRuleKey()).isEqualTo("javascript:S3812");
      assertThat(results.get(0).getQuickFixes()).hasSize(2);
      assertQuickFix(
        results.get(0).getQuickFixes().get(0),
        "Negate 'instanceof' expression instead of its left operand. This changes the current behavior.",
        "(5 instanceof number)",
        1,
        5,
        1,
        24
      );
      assertQuickFix(
        results.get(0).getQuickFixes().get(1),
        "Wrap negation in '()' to make the intention explicit. This preserves the current behavior.",
        "(!5)",
        1,
        4,
        1,
        6
      );
    });
  }

  private static ClientFileDto createFile(Path folderPath, String fileName, String content) {
    var filePath = folderPath.resolve(fileName);
    try {
      Files.writeString(filePath, content);
    } catch (IOException e) {
      throw new RuntimeException(e);
    }
    return new ClientFileDto(
      filePath.toUri(),
      folderPath.relativize(filePath),
      CONFIG_SCOPE_ID,
      false,
      null,
      filePath,
      null,
      null,
      true
    );
  }

  private void triggerAnalysisByFileOpened(ClientFileDto fileDTO) {
    backend.getFileService().didOpenFile(new DidOpenFileParams(CONFIG_SCOPE_ID, fileDTO.getUri()));
  }

  private void triggerAnalysisByFileChanged(ClientFileDto fileDTO, String content) {
    try {
      Files.writeString(fileDTO.getFsPath(), content);
    } catch (IOException e) {
      throw new RuntimeException(e);
    }

    backend
      .getFileService()
      .didUpdateFileSystem(new DidUpdateFileSystemParams(List.of(), List.of(fileDTO), List.of()));
  }

  private void initWithFiles(
    SonarLintTestHarness harness,
    Path baseDir,
    ClientFileDto... fileDTOs
  ) {
    client = harness
      .newFakeClient()
      .withInitialFs(CONFIG_SCOPE_ID, baseDir, Arrays.asList(fileDTOs))
      .build();

    backend = harness
      .newBackend()
      .withStandaloneEmbeddedPluginAndEnabledLanguage(
        new Plugin(
          Set.of(Language.JS, Language.TS, Language.CSS),
          TestUtils.JAVASCRIPT_PLUGIN_LOCATION,
          "",
          ""
        )
      )
      .withUnboundConfigScope(CONFIG_SCOPE_ID)
      .start(client);
  }

  private void assertResults(Consumer<List<RaisedIssueDto>> assertionLambda) {
    await()
      .atMost(30, TimeUnit.SECONDS)
      .untilAsserted(() -> {
        var results = client.getRaisedIssuesForScopeIdAsList(CONFIG_SCOPE_ID);
        assertionLambda.accept(results);
      });
  }

  private void assertQuickFix(
    QuickFixDto quickFix,
    String message,
    String code,
    int line,
    int column,
    int endLine,
    int endColumn
  ) {
    assertThat(quickFix.message()).isEqualTo(message);
    assertThat(quickFix.fileEdits()).hasSize(1);
    var fileEdit = quickFix.fileEdits().get(0);
    assertThat(fileEdit.textEdits()).hasSize(1);
    var textEdit = fileEdit.textEdits().get(0);
    assertThat(textEdit.newText()).isEqualTo(code);
    assertThat(textEdit.range())
      .extracting(
        TextRangeDto::getStartLine,
        TextRangeDto::getStartLineOffset,
        TextRangeDto::getEndLine,
        TextRangeDto::getEndLineOffset
      )
      .containsExactly(line, column, endLine, endColumn);
  }
}
