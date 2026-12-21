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
package org.sonar.plugins.javascript;

import static org.assertj.core.api.Assertions.assertThat;

import com.sonarsource.scanner.engine.sensor.test.fixtures.TestSonarRuntime;
import java.util.List;
import java.util.Objects;
import org.junit.jupiter.api.Test;
import org.sonar.api.Plugin;
import org.sonar.api.SonarEdition;
import org.sonar.api.SonarQubeSide;
import org.sonar.api.SonarRuntime;
import org.sonar.api.config.PropertyDefinition;
import org.sonar.api.utils.Version;
import org.sonar.css.CssLanguage;
import org.sonar.plugins.javascript.analysis.DefaultFilesystemCacheContext;
import org.sonar.plugins.javascript.analysis.NoOpFilesystemCacheContext;
import org.sonar.plugins.javascript.sonarlint.FSListenerImpl;

class JavaScriptPluginTest {

  public static final Version LTS_VERSION = Version.create(7, 9);

  @Test
  void count_extensions_lts() {
    Plugin.Context context = setupContext(
      TestSonarRuntime.forSonarQube(LTS_VERSION, SonarQubeSide.SERVER, SonarEdition.COMMUNITY)
    );
    assertThat(context.getExtensions()).isNotEmpty();
  }

  @Test
  void should_contain_right_properties_number() {
    assertThat(properties()).isNotEmpty();
  }

  @Test
  void should_register_sonarlint_extensions() {
    Plugin.Context context = setupContext(TestSonarRuntime.forSonarLint(LTS_VERSION));
    assertThat(context.getExtensions())
      .contains(FSListenerImpl.class, NoOpFilesystemCacheContext.class)
      .doesNotContain(DefaultFilesystemCacheContext.class);
  }

  @Test
  void should_not_register_the_file_listener_in_the_scanner() {
    Plugin.Context context = setupContext(
      TestSonarRuntime.forSonarQube(LTS_VERSION, SonarQubeSide.SCANNER, SonarEdition.COMMUNITY)
    );
    assertThat(context.getExtensions()).doesNotContain(FSListenerImpl.class);
  }

  @Test
  void should_enable_filesystem_context_collection_on_supported_sonarqube() {
    Plugin.Context context = setupContext(
      TestSonarRuntime.forSonarQube(
        Version.create(13, 4),
        SonarQubeSide.SERVER,
        SonarEdition.COMMUNITY
      )
    );

    assertThat(context.getExtensions()).contains(DefaultFilesystemCacheContext.class);
    assertThat(context.getExtensions()).doesNotContain(NoOpFilesystemCacheContext.class);
  }

  @Test
  void should_disable_filesystem_context_collection_on_older_sonarqube() {
    Plugin.Context context = setupContext(
      TestSonarRuntime.forSonarQube(
        Version.create(13, 3),
        SonarQubeSide.SERVER,
        SonarEdition.COMMUNITY
      )
    );

    assertThat(context.getExtensions()).contains(NoOpFilesystemCacheContext.class);
    assertThat(context.getExtensions()).doesNotContain(DefaultFilesystemCacheContext.class);
  }

  @Test
  void globalsDefaultValue() {
    var globals = properties()
      .stream()
      .filter(property -> JavaScriptPlugin.GLOBALS.equals(property.key()))
      .findFirst();
    assertThat(globals).isPresent();

    var defaultValue = globals.get().defaultValue().split(",");
    assertThat(defaultValue).containsExactly(
      "angular",
      "goog",
      "google",
      "OpenLayers",
      "d3",
      "dojo",
      "dojox",
      "dijit",
      "Backbone",
      "moment",
      "casper",
      "_",
      "sap"
    );
  }

  @Test
  void skipNodeProvisioningPropertyIsCorrectlyExposed() {
    var propertyDefinition = properties()
      .stream()
      .filter(item -> {
        return Objects.equals(item.key(), "sonar.scanner.skipNodeProvisioning");
      })
      .findFirst()
      .get();

    assertThat(propertyDefinition.name()).isEqualTo(
      "Skip the deployment of the embedded Node.js runtime"
    );
    assertThat(propertyDefinition.description()).isEqualTo(
      "Controls whether the scanner should skip the deployment of the embedded Node.js runtime, and use the host-provided runtime instead.<br><br>Analysis will fail if a compatible version of Node.js is not provided via <code>sonar.nodejs.executable</code> or the <code>PATH</code>."
    );
    assertThat(propertyDefinition.type().toString()).isEqualTo("BOOLEAN");
    assertThat(propertyDefinition.defaultValue()).isEqualTo("false");
    assertThat(propertyDefinition.category()).isEqualTo("JavaScript / TypeScript");
    assertThat(propertyDefinition.subCategory()).isEqualTo("General");
  }

  @Test
  void createTSProgramForOrphanFilesPropertyIsCorrectlyExposed() {
    var propertyDefinition = properties()
      .stream()
      .filter(item -> {
        return Objects.equals(item.key(), "sonar.javascript.createTSProgramForOrphanFiles");
      })
      .findFirst()
      .get();

    assertThat(propertyDefinition.name()).isEqualTo("Create TypeScript program for orphan files");
    assertThat(propertyDefinition.type().toString()).isEqualTo("BOOLEAN");
    assertThat(propertyDefinition.defaultValue()).isEqualTo("true");
    assertThat(propertyDefinition.category()).isEqualTo("JavaScript / TypeScript");
    assertThat(propertyDefinition.subCategory()).isEqualTo("TypeScript");
  }

  @Test
  void disableTypeCheckingPropertyIsCorrectlyExposed() {
    var propertyDefinition = properties()
      .stream()
      .filter(item -> {
        return Objects.equals(item.key(), "sonar.javascript.disableTypeChecking");
      })
      .findFirst()
      .get();

    assertThat(propertyDefinition.name()).isEqualTo("Disable TypeScript type checking");
    assertThat(propertyDefinition.type().toString()).isEqualTo("BOOLEAN");
    assertThat(propertyDefinition.defaultValue()).isEqualTo("false");
    assertThat(propertyDefinition.category()).isEqualTo("JavaScript / TypeScript");
    assertThat(propertyDefinition.subCategory()).isEqualTo("TypeScript");
  }

  @Test
  void stylesheetDiscoveryDefaultsIncludeAllStandardDialects() {
    var property = properties()
      .stream()
      .filter(item -> item.key().equals(CssLanguage.FILE_SUFFIXES_KEY))
      .findFirst()
      .orElseThrow();
    assertThat(property.defaultValue().split(",")).containsExactly(
      ".css",
      ".less",
      ".scss",
      ".sass"
    );
    assertThat(property.name()).isEqualTo("File Suffixes");
  }

  private List<PropertyDefinition> properties() {
    var extensions = setupContext(
      TestSonarRuntime.forSonarQube(LTS_VERSION, SonarQubeSide.SERVER, SonarEdition.COMMUNITY)
    ).getExtensions();

    return extensions
      .stream()
      .filter(extension -> {
        return extension instanceof PropertyDefinition;
      })
      .toList();
  }

  private Plugin.Context setupContext(SonarRuntime runtime) {
    Plugin.Context context = new Plugin.Context(runtime);
    new JavaScriptPlugin().define(context);
    return context;
  }
}
