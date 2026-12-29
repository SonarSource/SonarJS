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

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;

/**
 * Exercises the whole on-demand path against a real server: the plugin is installed from its resources ZIP, and
 * the scanner, starting with an empty user home, downloads the Node.js runtime from {@code /static/javascript/...}.
 */
@ExtendWith(OrchestratorStarter.class)
class OnDemandEmbeddedNodeTest {

  private static final String PROJECT_KEY = "onDemandEmbeddedNodeTest";

  @TempDir
  Path scannerHome;

  @Test
  void should_download_node_runtime_from_server() throws IOException {
    var orchestrator = OrchestratorStarter.ORCHESTRATOR;
    var build = OrchestratorStarter.createScanner()
      .setProjectDir(TestUtils.projectDir("eslint_based_rules"))
      .setProjectKey(PROJECT_KEY)
      .setProjectName(PROJECT_KEY)
      .setSourceDirs(".")
      .setProperty("sonar.userHome", scannerHome.toString());
    OrchestratorStarter.setEmptyProfile(PROJECT_KEY);

    var result = orchestrator.executeBuild(build);

    assertThat(result.isSuccess()).isTrue();
    assertThat(result.getLogsLines(l -> l.contains("Using embedded Node.js runtime."))).hasSize(1);
    assertThat(result.getLogsLines(l -> l.startsWith("ERROR"))).isEmpty();

    var runtime = downloadedRuntime();
    var expectedPlatform = System.getProperty("sonarjs.test.expectedNodePlatform");
    if (expectedPlatform != null) {
      assertThat(runtime.getFileName().toString()).isEqualTo(expectedPlatform);
    }
    assertThat(runtime.resolve("version.txt")).isRegularFile();
    var executable = runtime.resolve(OS.WINDOWS.isCurrentOs() ? "node.exe" : "node");
    assertThat(executable).isRegularFile();
    assertThat(
      result.getLogsLines(l -> l.contains("Using Node.js executable: '" + executable + "'."))
    ).hasSize(1);
  }

  private Path downloadedRuntime() throws IOException {
    try (var entries = Files.list(scannerHome.resolve("js/node-runtime"))) {
      var directories = entries.filter(Files::isDirectory).toList();
      assertThat(directories).hasSize(1);
      return directories.getFirst();
    }
  }
}
