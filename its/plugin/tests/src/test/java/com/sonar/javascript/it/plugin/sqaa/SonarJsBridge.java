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
import java.util.zip.ZipFile;

/**
 * The Node.js half of a SonarJS plugin, run as a standalone process.
 *
 * <p>The plugin jar packs its Node.js analysis server as an npm package ({@value #BUNDLE}). A scanner unpacks and
 * starts it itself. A host that runs the plugin without a scanner, such as the SQAA analyzer, starts it beforehand and
 * points the plugin to it with {@code SONARJS_EXISTING_NODE_PROCESS_PORT}. This does the same with a given plugin jar,
 * so that the Node.js side runs the same build as the Java side.
 */
final class SonarJsBridge implements AutoCloseable {

  private static final String BUNDLE = "sonarjs-1.0.0.tgz";

  private final Path logFile;
  private final int port;
  private final Process process;

  private SonarJsBridge(Path pluginJar, Path workDir) {
    var bundleDir = workDir.resolve("js-analyzer");
    extractBundle(pluginJar, bundleDir);
    logFile = workDir.resolve("node.log");
    var reservedPort = LocalProcesses.reservePort();
    port = reservedPort.port();
    ProcessBuilder command;
    try {
      command = new ProcessBuilder(
        LocalProcesses.findExecutable("node").toString(),
        "--max-old-space-size=1200",
        "package/bin/server.cjs",
        Integer.toString(port),
        "localhost"
      ).directory(bundleDir.toFile());
    } finally {
      // Released right before the analysis server binds it, or when the command cannot be built
      reservedPort.close();
    }
    process = LocalProcesses.start(command, logFile);
  }

  /** Unpacks the Node.js analysis server of {@code pluginJar} into {@code workDir} and starts it. */
  static SonarJsBridge start(Path pluginJar, Path workDir) {
    return new SonarJsBridge(pluginJar, workDir);
  }

  /** The port the analysis server listens on, for {@code SONARJS_EXISTING_NODE_PROCESS_PORT}. */
  int port() {
    return port;
  }

  boolean isAlive() {
    return process.isAlive();
  }

  /** The last lines of the analysis server output, to quote in a failure message. */
  String logTail() {
    return LocalProcesses.tail(logFile, 20);
  }

  private static void extractBundle(Path pluginJar, Path bundleDir) {
    try {
      Files.createDirectories(bundleDir);
      try (var zip = new ZipFile(pluginJar.toFile())) {
        var entry = zip.getEntry(BUNDLE);
        if (entry == null) {
          throw new IllegalStateException(BUNDLE + " not found in " + pluginJar);
        }
        try (var in = zip.getInputStream(entry)) {
          Files.copy(in, bundleDir.resolve(BUNDLE), StandardCopyOption.REPLACE_EXISTING);
        }
      }
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
    LocalProcesses.run(bundleDir, LocalProcesses.findExecutable("tar").toString(), "-xzf", BUNDLE);
  }

  @Override
  public void close() {
    LocalProcesses.stop(process);
  }
}
