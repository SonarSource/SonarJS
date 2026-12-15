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
import java.util.List;
import java.util.Objects;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import org.junit.jupiter.api.AfterEach;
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

  @AfterEach
  void forgetDeployments() {
    RulesBundles.forgetDeployments();
  }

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

  @Test
  void deploy_returns_the_first_deployment_to_every_later_analysis() throws IOException {
    TestRulesBundle[] bundle = { new TestRulesBundle("/test-rules-bundle.tgz") };
    Path firstAnalysis = Files.createDirectories(tempDir.resolve("first"));
    Path secondAnalysis = Files.createDirectories(tempDir.resolve("second"));

    List<Path> first = new RulesBundles(bundle).deploy(firstAnalysis);
    List<Path> second = new RulesBundles(bundle).deploy(secondAnalysis);

    assertThat(second).isEqualTo(first);
    assertThat(first)
      .singleElement()
      .satisfies(path -> assertThat(path).startsWithRaw(firstAnalysis).exists());
    assertThat(logTester.logs(Level.DEBUG))
      .filteredOn(log -> log.startsWith("Deploying custom rules bundle"))
      .hasSize(1);
  }

  @Test
  void deploy_deploys_again_when_the_entry_point_of_the_first_deployment_is_gone() throws IOException {
    TestRulesBundle[] bundle = { new TestRulesBundle("/test-rules-bundle.tgz") };
    Path firstAnalysis = Files.createDirectories(tempDir.resolve("first"));
    Path secondAnalysis = Files.createDirectories(tempDir.resolve("second"));
    List<Path> first = new RulesBundles(bundle).deploy(firstAnalysis);
    Files.delete(first.get(0));

    List<Path> second = new RulesBundles(bundle).deploy(secondAnalysis);

    assertThat(second)
      .singleElement()
      .satisfies(path -> assertThat(path).startsWithRaw(secondAnalysis).exists());
  }

  @Test
  void deploy_unpacks_into_a_directory_outside_the_temporary_folder_of_the_analysis() {
    TestRulesBundle[] bundle = { new TestRulesBundle("/test-rules-bundle.tgz") };

    List<Path> deployed = new RulesBundles(bundle).deploy();

    assertThat(deployed)
      .singleElement()
      .satisfies(path -> {
        assertThat(path)
          .startsWithRaw(Path.of(System.getProperty("java.io.tmpdir")))
          .exists();
        assertThat(path.toString()).contains("sonarjs-rules-bundles");
      });
  }

  @Test
  void deploy_without_bundles_returns_nothing() {
    assertThat(new RulesBundles().deploy()).isEmpty();
  }

  @Test
  void deploy_skips_a_bundle_that_cannot_be_extracted_and_removes_what_it_unpacked() {
    TestRulesBundle[] bundle = { new TestRulesBundle("/package.json") };

    assertThat(new RulesBundles(bundle).deploy(tempDir)).isEmpty();
    assertThat(logTester.logs(Level.ERROR))
      .singleElement()
      .asString()
      .startsWith("Failed to extract bundle");
    assertThat(tempDir).isEmptyDirectory();
  }

  @Test
  void deleteQuietly_deletes_the_deployed_bundles() throws IOException {
    Path location = Files.createDirectories(tempDir.resolve("location"));
    new RulesBundles(new TestRulesBundle[] {
      new TestRulesBundle("/test-rules-bundle.tgz"),
    }).deploy(location);

    RulesBundles.deleteQuietly(location);

    assertThat(location).doesNotExist();
  }

  public record TestRulesBundle(String bundlePath) implements RulesBundle {}
}
