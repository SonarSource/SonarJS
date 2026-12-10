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
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.file.Path;
import org.junit.jupiter.api.Test;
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
  void should_download_node_runtime_from_server() {
    assumeTrue(
      OrchestratorStarter.isPluginInstalledFromZip(),
      "The server does not support ZIP-packaged plugins"
    );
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
    // The scheduled DEV job runs on Ubuntu x64. Local runs can specify a different expected platform.
    var expectedPlatform = System.getProperty("sonarjs.test.expectedNodePlatform", "linux-x64");
    assertThat(
      scannerHome.resolve("js/node-runtime").resolve(expectedPlatform).resolve("version.txt")
    ).isRegularFile();
  }
}
