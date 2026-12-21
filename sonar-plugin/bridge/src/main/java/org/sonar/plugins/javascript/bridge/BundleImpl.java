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

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.annotation.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.sonar.api.config.Configuration;
import org.sonar.api.scanner.ResourceFetcher;
import org.sonar.api.scanner.ScannerSide;
import org.sonar.api.utils.TempFolder;
import org.sonarsource.api.sonarlint.SonarLintSide;

@ScannerSide
@SonarLintSide(lifespan = INSTANCE)
public class BundleImpl implements Bundle {

  private static final Logger LOG = LoggerFactory.getLogger(BundleImpl.class);

  static final String BRIDGE_RESOURCE = "bridge.tar.gz";
  public static final String DEFAULT_STARTUP_SCRIPT = "package/bin/server.cjs";

  @Nullable
  private final ResourceFetcher resourceFetcher;

  private Path deployLocation;
  private boolean warnedAboutFetchFailure;

  // The standalone parser and light SQAA have no resource fetcher.
  public BundleImpl() {
    this(null);
  }

  public BundleImpl(@Nullable ResourceFetcher resourceFetcher) {
    this.resourceFetcher = resourceFetcher;
  }

  @Override
  public void deploy(Configuration configuration, TempFolder tempFolder) throws IOException {
    deployLocation = resolveLocation(configuration, tempFolder);
    LOG.debug("Setting deploy location to {}", deployLocation);
  }

  private Path resolveLocation(
    Configuration configuration,
    TempFolder tempFolder
  ) throws IOException {
    if (resourceFetcher != null) {
      try {
        var cached = resourceFetcher.fetchAndExtract(
          ScannerEmbeddedNode.PLUGIN_KEY,
          BRIDGE_RESOURCE
        );
        var script = cached.resolve(DEFAULT_STARTUP_SCRIPT);
        if (Files.isRegularFile(script)) {
          return cached;
        }
        LOG.debug("Missing cached bridge script {}. Using the plugin JAR.", script);
      } catch (IllegalArgumentException e) {
        // Older IDEs supply a placeholder fetcher and may provide an extracted bridge instead.
        LOG.debug("Bridge resource unavailable: {}", e.getMessage());
        return legacyPathOrJar(configuration, tempFolder);
      } catch (RuntimeException e) {
        logFetchFailure(e);
      }
      return extractFromJar(tempFolder);
    }
    return legacyPathOrJar(configuration, tempFolder);
  }

  private void logFetchFailure(RuntimeException failure) {
    var message = "Cannot fetch the bridge. Using the plugin JAR.";
    if (
      warnedAboutFetchFailure ||
      failure instanceof IllegalStateException ||
      causedByIOException(failure)
    ) {
      LOG.debug(message, failure);
    } else {
      warnedAboutFetchFailure = true;
      LOG.warn(message, failure);
    }
  }

  private static boolean causedByIOException(Throwable failure) {
    // Core can wrap network and extraction failures in different runtime exceptions.
    for (var cause = failure.getCause(); cause != null; cause = cause.getCause()) {
      if (cause instanceof IOException) {
        return true;
      }
    }
    return false;
  }

  private Path legacyPathOrJar(
    Configuration configuration,
    TempFolder tempFolder
  ) throws IOException {
    var bundlePath = configuration.get(BridgeServerImpl.SONARLINT_BUNDLE_PATH);
    return bundlePath.isPresent() ? Path.of(bundlePath.get()) : extractFromJar(tempFolder);
  }

  private Path extractFromJar(TempFolder tempFolder) throws IOException {
    var directory = tempFolder.newDir("bridge-bundle").toPath();
    LOG.debug("Deploying the bridge server into {}", directory);
    try (InputStream bundle = getClass().getResourceAsStream("/sonarjs-1.0.0.tgz")) {
      if (bundle == null) {
        throw new IllegalStateException("The bridge server was not found in the plugin jar");
      }
      BundleUtils.extractFromClasspath(bundle, directory);
    }
    return directory;
  }

  @Override
  public String startServerScript() {
    return resolve(DEFAULT_STARTUP_SCRIPT);
  }

  @Override
  public String resolve(String relativePath) {
    return deployLocation.resolve(relativePath).toAbsolutePath().toString();
  }
}
