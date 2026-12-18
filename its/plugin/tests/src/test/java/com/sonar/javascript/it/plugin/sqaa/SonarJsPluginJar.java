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

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Collections;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * The SonarJS plugin jar of a plugin package, which the ITs install either as the plain jar or as the plugin ZIP.
 *
 * <p>The plugin ZIP wraps the jar under {@value #ZIP_PLUGIN_DIR} and adds the Node.js runtimes. The SQAA analyzer
 * loads a plain jar, and the Node.js bridge is inside the jar, so both need the jar.
 */
final class SonarJsPluginJar {

  private static final String ZIP_PLUGIN_DIR = "plugin/";

  private SonarJsPluginJar() {}

  /**
   * @param pluginPackage the plugin jar or the plugin ZIP that the IT server installs
   * @param targetDir where to extract the jar of a plugin ZIP
   * @return the plugin jar: {@code pluginPackage} itself, or the jar extracted from it
   */
  static Path resolve(Path pluginPackage, Path targetDir) {
    var name = pluginPackage.getFileName().toString();
    if (name.endsWith(".jar")) {
      return pluginPackage;
    }
    if (!name.endsWith(".zip")) {
      throw new IllegalArgumentException("Not a plugin jar or plugin ZIP: " + pluginPackage);
    }
    try (var zip = new ZipFile(pluginPackage.toFile())) {
      var jars = Collections.list(zip.entries())
        .stream()
        .filter(SonarJsPluginJar::isPluginJar)
        .toList();
      if (jars.size() != 1) {
        throw new IllegalStateException(
          "Expected exactly one " +
            ZIP_PLUGIN_DIR +
            "*.jar in " +
            pluginPackage +
            ", found " +
            jars.stream().map(ZipEntry::getName).toList()
        );
      }
      var entry = jars.get(0);
      var jar = Files.createDirectories(targetDir).resolve(
        Path.of(entry.getName()).getFileName().toString()
      );
      try (var in = zip.getInputStream(entry)) {
        Files.copy(in, jar, StandardCopyOption.REPLACE_EXISTING);
      }
      return jar;
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private static boolean isPluginJar(ZipEntry entry) {
    var name = entry.getName();
    return (
      !entry.isDirectory() &&
      name.startsWith(ZIP_PLUGIN_DIR) &&
      name.endsWith(".jar") &&
      name.indexOf('/', ZIP_PLUGIN_DIR.length()) < 0
    );
  }
}
