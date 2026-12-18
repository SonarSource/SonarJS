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

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.TimeUnit;

/** Helpers for the local processes the SQAA ITs start next to the IT server. */
final class LocalProcesses {

  private static final Duration STOP_TIMEOUT = Duration.ofSeconds(30);

  private LocalProcesses() {}

  /**
   * A port that is free now, for a process that starts right away. Another process can take it before it is bound,
   * so pick it as late as possible. When the port must be known long before the process starts, use
   * {@link #reservePort()}.
   */
  static int findOpenPort() {
    try (var reserved = reservePort()) {
      return reserved.port();
    }
  }

  /**
   * Reserves a free port until {@link ReservedPort#close()}: the port stays bound, so the OS cannot give it to another
   * process in the meantime. Release it right before the process that uses it starts.
   */
  static ReservedPort reservePort() {
    try {
      var socket = new ServerSocket();
      socket.setReuseAddress(true);
      socket.bind(new InetSocketAddress(0));
      return new ReservedPort(socket);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  /** A port held by a bound socket until it is closed. */
  static final class ReservedPort implements AutoCloseable {

    private final ServerSocket socket;
    private final int port;

    private ReservedPort(ServerSocket socket) {
      this.socket = socket;
      this.port = socket.getLocalPort();
    }

    int port() {
      return port;
    }

    /** Releases the port, so that the process that uses it can bind it. Does nothing when already released. */
    @Override
    public void close() {
      try {
        socket.close();
      } catch (IOException e) {
        throw new UncheckedIOException(e);
      }
    }
  }

  /** The executable the CI job provides, for example the Node.js version that mise selects for the job. */
  static Path findExecutable(String name) {
    var path = System.getenv("PATH");
    if (path != null) {
      for (var dir : path.split(File.pathSeparator)) {
        var candidate = Path.of(dir, name);
        if (Files.isExecutable(candidate)) {
          return candidate.toAbsolutePath();
        }
      }
    }
    throw new IllegalStateException(name + " not found in PATH");
  }

  /** Runs a command to completion and fails if it does not succeed. */
  static void run(Path directory, String... command) {
    Process process;
    try {
      process = new ProcessBuilder(command).directory(directory.toFile()).inheritIO().start();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
    try {
      if (!process.waitFor(2, TimeUnit.MINUTES)) {
        process.destroyForcibly();
        throw new IllegalStateException("Command timed out: " + String.join(" ", command));
      }
    } catch (InterruptedException e) {
      process.destroyForcibly();
      Thread.currentThread().interrupt();
      throw new IllegalStateException("Command interrupted: " + String.join(" ", command), e);
    }
    if (process.exitValue() != 0) {
      throw new IllegalStateException(
        "Command failed with exit code " + process.exitValue() + ": " + String.join(" ", command)
      );
    }
  }

  /** Starts a long-running process, with its output in {@code logFile}. */
  static Process start(ProcessBuilder builder, Path logFile) {
    try {
      return builder.redirectErrorStream(true).redirectOutput(logFile.toFile()).start();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  /** Stops a process, forcibly when it does not stop in time. Does nothing for a null process. */
  static void stop(Process process) {
    if (process == null) {
      return;
    }
    process.destroy();
    try {
      if (!process.waitFor(STOP_TIMEOUT.toSeconds(), TimeUnit.SECONDS)) {
        process.destroyForcibly();
      }
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      process.destroyForcibly();
    }
  }

  /** The last lines of a log, to quote in a failure message. */
  static String tail(Path logFile, int lines) {
    try {
      var all = Files.readAllLines(logFile, StandardCharsets.UTF_8);
      return String.join("\n", all.subList(Math.max(0, all.size() - lines), all.size()));
    } catch (IOException e) {
      return "(no log: " + e.getMessage() + ")";
    }
  }

  static void sleep(Duration duration) {
    try {
      Thread.sleep(duration.toMillis());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException(e);
    }
  }
}
