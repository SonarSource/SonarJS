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
package com.sonar.javascript.it.plugin.sqaa;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SonarJsPluginJarTest {

  private static final String BUNDLE = "sonarjs-1.0.0.tgz";

  @TempDir
  Path dir;

  @Test
  void returnsAPluginJarAsIs() throws IOException {
    var jar = zip(dir.resolve("sonar-javascript-plugin-1.0.jar"), Map.of(BUNDLE, "bundle"));

    assertThat(SonarJsPluginJar.resolve(jar, dir.resolve("extracted"))).isEqualTo(jar);
  }

  @Test
  void extractsThePluginJarOfAPluginZip() throws IOException {
    var jarContent = Files.readAllBytes(zip(dir.resolve("inner.jar"), Map.of(BUNDLE, "bundle")));
    var pluginZip = zip(
      dir.resolve("sonar-javascript-plugin-zip-1.0.zip"),
      Map.of(
        "plugin/sonar-javascript-plugin-1.0.jar",
        jarContent,
        "resources/node-linux-x64.tar.xz",
        "runtime".getBytes(UTF_8)
      )
    );

    var jar = SonarJsPluginJar.resolve(pluginZip, dir.resolve("extracted"));

    assertThat(jar).hasFileName("sonar-javascript-plugin-1.0.jar").hasBinaryContent(jarContent);
    try (var zip = new ZipFile(jar.toFile())) {
      assertThat(zip.getEntry(BUNDLE)).as("Node.js bridge of the extracted jar").isNotNull();
    }
  }

  @Test
  void failsWhenAPluginZipHasNoPluginJar() throws IOException {
    var pluginZip = zip(dir.resolve("plugin.zip"), Map.of("resources/node.tar.xz", "runtime"));

    assertThatThrownBy(() -> SonarJsPluginJar.resolve(pluginZip, dir.resolve("extracted")))
      .isInstanceOf(IllegalStateException.class)
      .hasMessageContaining("Expected exactly one plugin/*.jar");
  }

  @Test
  void failsWhenAPluginZipHasSeveralPluginJars() throws IOException {
    var pluginZip = zip(
      dir.resolve("plugin.zip"),
      Map.of("plugin/a.jar", "a", "plugin/b.jar", "b")
    );

    assertThatThrownBy(() -> SonarJsPluginJar.resolve(pluginZip, dir.resolve("extracted")))
      .isInstanceOf(IllegalStateException.class)
      .hasMessageContaining("Expected exactly one plugin/*.jar");
  }

  @Test
  void failsOnAnotherFile() {
    var file = dir.resolve("plugin.tgz");

    assertThatThrownBy(() -> SonarJsPluginJar.resolve(file, dir.resolve("extracted")))
      .isInstanceOf(IllegalArgumentException.class)
      .hasMessageContaining("Not a plugin jar or plugin ZIP");
  }

  private static Path zip(Path file, Map<String, ?> entries) throws IOException {
    try (var out = new ZipOutputStream(Files.newOutputStream(file))) {
      for (var entry : entries.entrySet()) {
        out.putNextEntry(new ZipEntry(entry.getKey()));
        var content = entry.getValue();
        out.write(content instanceof byte[] bytes ? bytes : content.toString().getBytes(UTF_8));
        out.closeEntry();
      }
    }
    return file;
  }
}
