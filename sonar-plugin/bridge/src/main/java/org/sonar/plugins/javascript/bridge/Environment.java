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
package org.sonar.plugins.javascript.bridge;

import static org.sonarsource.api.sonarlint.SonarLintSide.INSTANCE;

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Objects;
import java.util.stream.Stream;
import org.sonar.api.config.Configuration;
import org.sonar.api.scanner.ScannerSide;
import org.sonarsource.api.sonarlint.SonarLintSide;

/**
 * Class to access host parameters.
 * This abstraction is necessary to mock it in tests.
 */
@ScannerSide
@SonarLintSide(lifespan = INSTANCE)
public class Environment {

  private final Configuration configuration;

  public Environment(Configuration configuration) {
    this.configuration = configuration;
  }

  public Path getSonarUserHome() {
    return Stream.of(
      configuration.get("sonar.userHome").orElse(null),
      System.getenv("SONAR_USER_HOME"),
      defaultSonarUserHome()
    )
      .filter(Objects::nonNull)
      .findFirst()
      .map(Path::of)
      .get();
  }

  public static String defaultSonarUserHome() {
    return System.getProperty("user.home") + File.separator + ".sonar";
  }

  public String getOsName() {
    return System.getProperty("os.name");
  }

  public String getOsArch() {
    return System.getProperty("os.arch");
  }

  static String normalizeArchitecture(String architecture) {
    return switch (architecture.toLowerCase(Locale.ROOT)) {
      case "amd64", "x86_64" -> "x86_64";
      case "aarch64", "arm64" -> "aarch64";
      default -> "";
    };
  }

  public boolean isMusl() {
    var architecture = normalizeArchitecture(getOsArch());
    if (architecture.isEmpty()) {
      return false;
    }
    var loader = Path.of("/lib", "ld-musl-" + architecture + ".so.1");
    return isMusl(Path.of("/etc/alpine-release"), Path.of("/proc/self/maps"), loader);
  }

  static boolean isMusl(Path alpineRelease, Path processMaps, Path muslLoader) {
    if (Files.exists(alpineRelease)) {
      return true;
    }
    try (var mappings = Files.lines(processMaps)) {
      // Resolve aliases such as ld-musl-aarch64.so.1 -> libc.so. A glibc host may have musl installed too.
      var mappedLoader = " " + muslLoader.toRealPath();
      return mappings.anyMatch(mapping -> mapping.endsWith(mappedLoader));
    } catch (IOException | UncheckedIOException e) {
      return false;
    }
  }
}
