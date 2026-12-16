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

import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLConnection;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileAttribute;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import javax.annotation.CheckForNull;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.sonar.api.scanner.ScannerSide;
import org.sonar.plugins.javascript.api.RulesBundle;
import org.sonarsource.api.sonarlint.SonarLintSide;

@ScannerSide
@SonarLintSide(lifespan = SonarLintSide.INSTANCE)
public class RulesBundles {

  private static final Logger LOG = LoggerFactory.getLogger(RulesBundles.class);

  /**
   * Restricts {@link #jvmDeployLocation()} to its owner, since it is created directly under the
   * shared system temporary directory, which other users on the host may be able to write to.
   */
  private static final FileAttribute<?> OWNER_ONLY_PERMISSIONS = PosixFilePermissions.asFileAttribute(
    PosixFilePermissions.fromString("rwx------")
  );

  /**
   * The deployed entry point of each bundle in this JVM, by bundle URL. A Node.js process
   * imports a module once per path and keeps every module it imported, so a process that serves
   * several analyses would evaluate and keep the bundle again for each of them if every analysis
   * deployed it to a new directory (JS-3127). Every analysis therefore gets the first deployment
   * for as long as its entry point exists.
   */
  private static final Map<String, Path> DEPLOYED_BUNDLES = new HashMap<>();

  /**
   * Where {@link #deploy()} unpacks the bundles: a directory that lives as long as the JVM, since
   * the temporary folder of an analysis is deleted when the analysis ends, while the Node.js
   * process may keep using the bundle.
   */
  @CheckForNull
  private static Path jvmDeployLocation;

  private final List<URL> bundleUrls;
  private final List<RulesBundle> bundles;

  /**
   * This constructor is used by pico container when no RulesBundle is provided on classpath
   */
  public RulesBundles() {
    this.bundles = Collections.emptyList();
    this.bundleUrls = Collections.emptyList();
  }

  public RulesBundles(RulesBundle[] rulesBundles) {
    bundles = List.of(rulesBundles);
    bundleUrls = Arrays.stream(rulesBundles)
      .map(bundle -> {
        URL resource = bundle.getClass().getResource(bundle.bundlePath());
        if (resource == null) {
          throw new IllegalStateException(
            String.format("Resource for bundle %s from %s not found.", bundle.bundlePath(), bundle)
          );
        }
        return resource;
      })
      .toList();
  }

  /**
   * Deploy the bundles, once per JVM, and return the paths of the deployed modules
   */
  public List<Path> deploy() {
    if (bundleUrls.isEmpty()) {
      return Collections.emptyList();
    }
    Path location = jvmDeployLocation();
    return location == null ? Collections.emptyList() : deploy(location);
  }

  /**
   * Deploy the bundles that are not deployed yet into the given location, and return the paths of
   * all deployed modules
   */
  List<Path> deploy(Path location) {
    synchronized (DEPLOYED_BUNDLES) {
      List<Path> unpackedBundles = new ArrayList<>();
      bundleUrls.forEach(bundle -> {
        Path deployed = DEPLOYED_BUNDLES.get(bundle.toString());
        if (deployed == null || !Files.exists(deployed)) {
          deployed = deploy(bundle, location);
          if (deployed == null) {
            return;
          }
          DEPLOYED_BUNDLES.put(bundle.toString(), deployed);
        }
        unpackedBundles.add(deployed);
      });
      return unpackedBundles;
    }
  }

  // Visible for testing: a test that deploys into its own location must not get the deployment of
  // another test
  static void forgetDeployments() {
    synchronized (DEPLOYED_BUNDLES) {
      DEPLOYED_BUNDLES.clear();
    }
  }

  @CheckForNull
  private static Path deploy(URL bundle, Path target) {
    Path location;
    try {
      location = Files.createTempDirectory(target, "custom-rules");
    } catch (IOException e) {
      LOG.error("Failed to extract bundle " + bundle, e);
      return null;
    }
    boolean deployed = false;
    try {
      LOG.debug("Deploying custom rules bundle {} to {}", bundle, location);
      URLConnection connection = bundle.openConnection();
      // Keep the plugin JAR out of the JVM-wide JAR URL cache.
      connection.setUseCaches(false);
      try (InputStream stream = connection.getInputStream()) {
        BundleUtils.extractFromClasspath(stream, location);
      }
      Path deployedBundle = location.resolve("package").toAbsolutePath();
      if (!Files.exists(deployedBundle)) {
        // Inside tgz we expect "package" directory, this is npm contract.
        // see https://stackoverflow.com/questions/29717774/npm-pack-rename-package-directory
        throw new IllegalStateException(
          "Failed to deploy bundle " + bundle + ". Didn't find 'package' dir."
        );
      }
      deleteOnExit(location);
      deployed = true;
      return deployedBundle.resolve("dist").resolve("rules.js");
    } catch (IOException e) {
      LOG.error("Failed to extract bundle " + bundle, e);
      return null;
    } finally {
      if (!deployed) {
        deleteQuietly(location);
      }
    }
  }

  @CheckForNull
  private static synchronized Path jvmDeployLocation() {
    if (jvmDeployLocation == null || !Files.isDirectory(jvmDeployLocation)) {
      try {
        FileAttribute<?>[] attributes = FileSystems
          .getDefault()
          .supportedFileAttributeViews()
          .contains("posix")
          ? new FileAttribute<?>[] { OWNER_ONLY_PERMISSIONS }
          : new FileAttribute<?>[0];
        Path location = Files.createTempDirectory("sonarjs-rules-bundles", attributes);
        deleteOnExit(location);
        jvmDeployLocation = location;
      } catch (IOException e) {
        LOG.error("Failed to create the deploy location of the rules bundles", e);
        return null;
      }
    }
    return jvmDeployLocation;
  }

  /**
   * Deletes the deployment when the JVM exits. Not a shutdown hook: a hook would keep this class,
   * and with it the plugin classloader, reachable until then. The JVM deletes in the reverse order
   * of registration, so registering a directory before its content deletes the content first.
   */
  @SuppressWarnings("java:S2308")
  private static void deleteOnExit(Path location) throws IOException {
    try (Stream<Path> paths = Files.walk(location)) {
      paths.forEach(path -> path.toFile().deleteOnExit());
    }
  }

  // Visible for testing
  static void deleteQuietly(Path directory) {
    try (Stream<Path> paths = Files.walk(directory)) {
      for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) {
        Files.deleteIfExists(path);
      }
    } catch (IOException e) {
      LOG.debug("Failed to delete {}", directory, e);
    }
  }
}
