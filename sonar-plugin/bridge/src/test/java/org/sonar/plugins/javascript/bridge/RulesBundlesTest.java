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
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Objects;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.event.Level;
import org.sonar.api.testfixtures.log.LogTesterJUnit5;
import org.sonar.plugins.javascript.api.RulesBundle;

class RulesBundlesTest {

  @TempDir
  Path tempDir;

  @RegisterExtension
  public LogTesterJUnit5 logTester = new LogTesterJUnit5().setLevel(Level.DEBUG);

  @Test
  void test_not_exists() {
    RulesBundle[] missingBundle = { new TestRulesBundle("missing.tgz") };
    assertThatThrownBy(() -> new RulesBundles(missingBundle)).isInstanceOf(
      IllegalStateException.class
    );
  }

  @Test
  void test_empty() {
    RulesBundles rulesBundles = new RulesBundles();
    assertThat(rulesBundles.deploy(tempDir)).isEmpty();
  }

  @Test
  void test_deploy_should_log_deployment_in_debug() {
    String filename = "/test-bundle.tgz";
    TestRulesBundle rulesBundle = new TestRulesBundle(filename);
    RulesBundles rulesBundles = new RulesBundles(new TestRulesBundle[] { rulesBundle });
    rulesBundles.deploy(tempDir);
    assertThat(logTester.logs(Level.DEBUG)).hasSize(1);
    assertThat(logTester.logs(Level.DEBUG).get(0)).startsWith("Deploying custom rules bundle");
    assertThat(logTester.logs(Level.DEBUG).get(0)).contains(filename);
  }

  @Test
  @EnabledOnOs(OS.WINDOWS)
  void test_deploy_releases_bundle_jar() throws Exception {
    Path bundleJar = tempDir.resolve("custom-rules.jar");
    String bundleClassEntry = TestRulesBundle.class.getName().replace('.', '/') + ".class";
    String bundleEntry = "jar-only-bundle.tgz";
    try (var jar = new JarOutputStream(Files.newOutputStream(bundleJar))) {
      addJarEntry(jar, bundleClassEntry, "/" + bundleClassEntry);
      addJarEntry(jar, bundleEntry, "/test-bundle.tgz");
    }

    try (
      var loader = new URLClassLoader(
        new URL[] { bundleJar.toUri().toURL() },
        RulesBundle.class.getClassLoader()
      ) {
        RulesBundle loadBundle(String bundlePath) throws ReflectiveOperationException {
          return findClass(TestRulesBundle.class.getName())
            .asSubclass(RulesBundle.class)
            .getConstructor(String.class)
            .newInstance(bundlePath);
        }
      }
    ) {
      RulesBundle bundle = loader.loadBundle("/" + bundleEntry);
      assertThat(new RulesBundles(new RulesBundle[] { bundle }).deploy(tempDir)).hasSize(1);
    }

    Files.delete(bundleJar);
  }

  private static void addJarEntry(
    JarOutputStream jar,
    String name,
    String resource
  ) throws IOException {
    try (var input = Objects.requireNonNull(RulesBundlesTest.class.getResourceAsStream(resource))) {
      jar.putNextEntry(new JarEntry(name));
      input.transferTo(jar);
      jar.closeEntry();
    }
  }

  public record TestRulesBundle(String bundlePath) implements RulesBundle {}
}
