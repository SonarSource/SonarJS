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

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.sonar.scanner.plugin.api.impl.config.MapSettings;

class EnvironmentTest {

  @TempDir
  Path tempDir;

  @ParameterizedTest
  @CsvSource({
    "amd64, x86_64",
    "x86_64, x86_64",
    "aarch64, aarch64",
    "arm64, aarch64",
    "i386, ''",
  })
  void normalizesArchitectureForPlatformAndMuslLoader(String reported, String expected) {
    assertThat(Environment.normalizeArchitecture(reported)).isEqualTo(expected);
  }

  @ParameterizedTest
  @ValueSource(strings = { "ld-musl-x86_64.so.1", "ld-musl-aarch64.so.1", "libc.so" })
  void detectsMuslOutsideAlpine(String loaderFile) throws Exception {
    var loader = Files.createFile(tempDir.resolve(loaderFile));
    var maps = Files.writeString(
      tempDir.resolve("maps"),
      "7f00-7f01 r-xp 00000000 00:00 1 " + loader.toRealPath()
    );
    assertThat(Environment.isMusl(tempDir.resolve("alpine-release"), maps, loader)).isTrue();
  }

  @Test
  void detectsAlpineWithoutProcessMappings() throws Exception {
    var alpineRelease = Files.createFile(tempDir.resolve("alpine-release"));
    assertThat(
      Environment.isMusl(alpineRelease, tempDir.resolve("missing-maps"), tempDir.resolve("loader"))
    ).isTrue();
  }

  @Test
  void doesNotDetectMuslWhenTheLoaderIsInstalledButNotMapped() throws Exception {
    var loader = Files.createFile(tempDir.resolve("ld-musl-x86_64.so.1"));
    var maps = Files.writeString(
      tempDir.resolve("maps"),
      "7f00-7f01 r-xp 00000000 00:00 1 /lib64/ld-linux-x86-64.so.2"
    );
    assertThat(Environment.isMusl(tempDir.resolve("alpine-release"), maps, loader)).isFalse();
  }

  @Test
  void sonar_user_home() {
    var conf = new MapSettings();
    conf.setProperty("sonar.userHome", "/home/user/.sonar");
    Path sonarUserHome = new Environment(conf.asConfig()).getSonarUserHome();
    assertThat(sonarUserHome).isEqualTo(Path.of("/home/user/.sonar"));
  }
}
