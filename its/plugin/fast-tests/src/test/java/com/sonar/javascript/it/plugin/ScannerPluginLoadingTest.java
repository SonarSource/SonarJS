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
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;

import com.sonarsource.scanner.engine.sensor.test.fixtures.TestSonarRuntime;
import org.junit.jupiter.api.Test;
import org.sonar.api.Plugin;
import org.sonar.api.SonarEdition;
import org.sonar.api.SonarQubeSide;
import org.sonar.api.utils.Version;
import org.sonar.plugins.javascript.JavaScriptPlugin;
import org.sonar.plugins.javascript.analysis.WebSensor;

class ScannerPluginLoadingTest {

  @Test
  void loadsScannerExtensionsWithoutSonarLintApi() {
    var loader = JavaScriptPlugin.class.getClassLoader();
    assertThat(
      loader.getResource(
        "org/sonarsource/sonarlint/plugin/api/module/file/ModuleFileListener.class"
      )
    ).isNull();

    var runtime = TestSonarRuntime.forSonarQube(
      Version.create(14, 3),
      SonarQubeSide.SCANNER,
      SonarEdition.COMMUNITY
    );
    var context = new Plugin.Context(runtime);
    new JavaScriptPlugin().define(context);

    assertThat(context.getExtensions()).contains(WebSensor.class);
    // Class literals alone do not resolve the types used in extension signatures.
    for (var extension : context.getExtensions()) {
      if (extension instanceof Class<?> type) {
        assertDoesNotThrow(type::getDeclaredConstructors, type::getName);
        assertDoesNotThrow(type::getDeclaredMethods, type::getName);
      }
    }
  }
}
