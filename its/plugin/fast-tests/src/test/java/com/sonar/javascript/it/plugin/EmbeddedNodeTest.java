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

import com.sonarsource.scanner.integrationtester.dsl.Log;
import com.sonarsource.scanner.integrationtester.dsl.ScannerInput;
import com.sonarsource.scanner.integrationtester.dsl.SonarServerContext;
import com.sonarsource.scanner.integrationtester.runner.ScannerRunner;
import com.sonarsource.scanner.integrationtester.runner.ScannerRunnerConfig;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.sonar.plugins.javascript.JavaScriptLanguage;

class EmbeddedNodeTest {

  private static final SonarServerContext SERVER_CONTEXT = SonarScannerIntegrationHelper.getContext(
    SonarScannerIntegrationHelper.serverContextWithoutNodeOverride(),
    List.of(JavaScriptLanguage.KEY),
    List.of(SonarScannerIntegrationHelper.getJavascriptPlugin()),
    List.of(Path.of("src", "test", "resources", "eslint-based-rules.xml"))
  );

  @Test
  void embedded_node() {
    var projectKey = "eslint_based_rules";
    var projectDir = TestUtils.projectDir(projectKey);

    var build = ScannerInput.create(projectKey, projectDir).withVerbose().withScmDisabled().build();

    var result = ScannerRunner.run(SERVER_CONTEXT, build, ScannerRunnerConfig.builder().build());

    assertThat(result.exitCode())
      .withFailMessage(
        "Scanner exited with code %s. Output:%n%s",
        result.exitCode(),
        result.logOutput().stream().map(Log::message).toList()
      )
      .isEqualTo(0);
    assertThat(result.logOutput())
      .filteredOn(
        l ->
          l.level().equals(Log.Level.INFO) && l.message().equals("Using embedded Node.js runtime.")
      )
      .hasSize(1);
    assertThat(result.logOutput())
      .extracting(Log::message)
      .anyMatch(message -> message.startsWith("Setting deploy location to "))
      .noneMatch(message -> message.startsWith("Deploying the bridge server into "));
    assertThat(result.logOutput())
      .filteredOn(l -> l.level().equals(Log.Level.ERROR))
      .isEmpty();
  }
}
