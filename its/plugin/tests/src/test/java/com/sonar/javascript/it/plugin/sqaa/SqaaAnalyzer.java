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

import com.google.gson.JsonParser;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * The SQAA analyzer service, run next to an IT server as a local process, with the SonarJS plugin under test.
 *
 * <p>SonarQube Server forwards agentic analyses to the analyzer ({@code sonar.vortex.analysis.url}). The analyzer
 * restores the context the server stores and replays it with the plugin. It starts with a JavaScript-only configuration:
 * only the plugin under test, only the JavaScript analyzer, no followup analyzers, and the plugin's own Node.js
 * analysis server ({@link SonarJsBridge}). So both halves of the replay run the build under test.
 *
 * <p>The analyzer always configures a .NET sidecar, which is not started. Its overall health therefore stays DOWN: it is
 * ready when the checks that a JavaScript analysis needs are UP.
 */
public final class SqaaAnalyzer implements AutoCloseable {

  /** System property with the path of the analyzer jar, set by the {@code sqaa-analyzer} Maven profile. */
  public static final String JAR_PROPERTY = "sqaa.analyzer.jar";

  private static final String SPRING_PROFILES = "mutualized,server";
  private static final String JAVASCRIPT_ANALYZER =
    "com.sonarsource.a3s.analyzer.javascript.JavaScriptA3SAnalyzer";
  private static final String NO_CONTEXT_ANALYZER =
    "com.sonarsource.analysisasaservice.common.a3s.NoContextA3SAnalyzer";

  /** The health checks a JavaScript analysis needs. The .NET check, {@code runtime-services}, is not one. */
  private static final Set<String> REQUIRED_CHECKS = Set.of(
    "storage",
    "sonarjs-lease",
    "sonarqube-connectivity"
  );
  private static final Duration START_TIMEOUT = Duration.ofMinutes(3);
  private static final Duration HEALTH_POLL_INTERVAL = Duration.ofSeconds(2);

  private final Path jar;
  private final Path workDir;
  private final Path logFile;
  // Held from creation, because the server must know the analyzer URL at install, minutes before the analyzer starts
  private final LocalProcesses.ReservedPort httpPort = LocalProcesses.reservePort();
  private final HttpClient httpClient = HttpClient.newHttpClient();

  // Set by start()
  private SonarJsBridge bridge;
  private Process process;
  private static final boolean IMAGE = "image".equals(System.getenv("SQAA_VARIANT"));
  private Vortex container;

  private SqaaAnalyzer(Path jar, Path workDir) {
    this.jar = jar.toAbsolutePath();
    this.workDir = workDir.toAbsolutePath();
    this.logFile = this.workDir.resolve("analyzer.log");
  }

  /**
   * The analyzer of the jar in {@value #JAR_PROPERTY}, or empty when the property is not set, that is, when the
   * {@code sqaa-analyzer} Maven profile is not active.
   */
  public static Optional<SqaaAnalyzer> fromSystemProperty(Path workDir) {
    return Optional.ofNullable(System.getProperty(JAR_PROPERTY))
      .filter(path -> !path.isBlank())
      .map(Path::of)
      .map(jar -> {
        if (!IMAGE && !Files.isRegularFile(jar)) {
          throw new IllegalStateException("SQAA analyzer jar not found: " + jar);
        }
        return new SqaaAnalyzer(jar, workDir);
      });
  }

  /** The base URL SonarQube Server forwards agentic analyses to, known before the analyzer starts. */
  String url() {
    return "http://localhost:" + httpPort.port();
  }

  /**
   * @param sonarQubeUrl the IT server, which the analyzer calls back to restore the context
   * @param pluginPackage the SonarJS plugin under test, as the IT server installs it: the plugin jar or the plugin ZIP
   * @param signingSecretFile the server's instance secret, to verify the server's signed calls
   * @param storageDir the server's FILESYSTEM context storage, which the analyzer restores the context from
   */
  void start(String sonarQubeUrl, Path pluginPackage, Path signingSecretFile, Path storageDir) {
    try {
      long start = System.nanoTime();
      Files.createDirectories(workDir);
      // The analyzer and the Node.js bridge both need the plugin jar, whatever the server installs
      var pluginJar = SonarJsPluginJar.resolve(pluginPackage, workDir.resolve("plugin"));
      if (IMAGE) {
        var bundle = workDir.resolve("js-analyzer");
        SonarJsBridge.extractBundle(pluginJar, bundle);
        var key = AgenticSigning.writeSharedKeyFile(signingSecretFile, workDir.resolve("agentic-shared.key"));
        int port = httpPort.port();
        httpPort.close();
        container = new Vortex(port, sonarQubeUrl, pluginJar, bundle, key, storageDir);
        container.start();
        container.verify(pluginJar, bundle);
        report(start);
        container.sample("startup");
        return;
      }
      bridge = SonarJsBridge.start(pluginJar, workDir);
      var grpcPort = LocalProcesses.reservePort();
      ProcessBuilder command;
      try {
        command = command(
          writeConfig(pluginJar),
          signingSecretFile,
          storageDir,
          sonarQubeUrl,
          grpcPort.port()
        );
      } finally {
        // Released right before the analyzer binds them, or when the command cannot be built
        httpPort.close();
        grpcPort.close();
      }
      process = LocalProcesses.start(command, logFile);
      waitUntilReady();
      report(start);
    } catch (IOException e) {
      close();
      throw new UncheckedIOException(e);
    } catch (RuntimeException e) {
      close();
      throw e;
    }
  }

  /** The current end of the analyzer log, to read only what one analysis writes with {@link #logSince}. */
  public int logLength() {
    return log().length();
  }

  /** What the analyzer logged since {@code offset}, a value of {@link #logLength()}, to check how it handled one analysis. */
  public String logSince(int offset) {
    var log = log();
    return log.substring(Math.min(offset, log.length()));
  }

  private void report(long start) {
    System.out.println("SQAA_BENCH ready_ms=" + (System.nanoTime() - start) / 1_000_000);
  }

  private String log() {
    if (container != null) return container.getLogs();
    try {
      return Files.readString(logFile, StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  /** Spring configuration that replaces the analyzer's analyzers and plugins with the JavaScript ones only. */
  private Path writeConfig(Path pluginJar) throws IOException {
    var contextItemsDir = Files.createDirectories(workDir.resolve("context-items"));
    return Files.writeString(
      workDir.resolve("javascript-only.yml"),
      String.join(
        "\n",
        "analysis:",
        "  a3s-analyzers:",
        "    - " + NO_CONTEXT_ANALYZER,
        "    - " + JAVASCRIPT_ANALYZER,
        "  followups: []",
        "  plugins:",
        "    - path: " + pluginJar.toAbsolutePath(),
        "proxy-app:",
        "  context-items-folder: " + contextItemsDir,
        ""
      )
    );
  }

  private ProcessBuilder command(
    Path config,
    Path signingSecretFile,
    Path storageDir,
    String sonarQubeUrl,
    int grpcPort
  ) throws IOException {
    var keyFile = AgenticSigning.writeSharedKeyFile(
      signingSecretFile,
      workDir.resolve("agentic-shared.key")
    );
    var treeSitterDir = Files.createDirectories(workDir.resolve("tree-sitter"));
    var builder = new ProcessBuilder(
      Path.of(System.getProperty("java.home"), "bin", "java").toString(),
      "-Dtree-sitter-lib=" + treeSitterDir,
      "-jar",
      jar.toString(),
      "--spring.config.additional-location=file:" + config,
      "--server.port=" + httpPort.port(),
      "--spring.grpc.server.port=" + grpcPort
    ).directory(workDir.toFile());
    // The environment the analyzer image sets, adapted to local ports and paths
    builder
      .environment()
      .putAll(
        Map.of(
          "SPRING_PROFILES_ACTIVE",
          SPRING_PROFILES,
          "SONARJS_EXISTING_NODE_PROCESS_PORT",
          Integer.toString(bridge.port()),
          "A3S_ANALYZER_ADDRESS",
          "static://localhost:" + grpcPort,
          "A3S_PROXY_ADDRESS",
          "static://localhost:" + grpcPort,
          "VORTEX_ANALYSIS_SONARQUBE_URL",
          sonarQubeUrl,
          "AGENTIC_ORCHESTRATOR_SIGNING_KEY_PATH",
          keyFile.toString(),
          "SONAR_AGENTIC_STORAGE_TYPE",
          "FILESYSTEM",
          "SONAR_AGENTIC_STORAGE_FILESYSTEM_BASE_DIR",
          storageDir.toAbsolutePath().toString()
        )
      );
    return builder;
  }

  private void waitUntilReady() {
    var deadline = Instant.now().plus(START_TIMEOUT);
    var health = "";
    while (Instant.now().isBefore(deadline)) {
      if (!bridge.isAlive()) {
        throw new IllegalStateException(
          "The SonarJS Node.js bridge of the SQAA analyzer exited:\n" + bridge.logTail()
        );
      }
      if (!process.isAlive()) {
        throw new IllegalStateException(
          "The SQAA analyzer exited with code " +
            process.exitValue() +
            ":\n" +
            LocalProcesses.tail(logFile, 40)
        );
      }
      health = health();
      if (requiredChecksUp(health)) {
        return;
      }
      LocalProcesses.sleep(HEALTH_POLL_INTERVAL);
    }
    throw new IllegalStateException(
      "The SQAA analyzer was not ready within " +
        START_TIMEOUT +
        ". Health: " +
        health +
        "\nAnalyzer log:\n" +
        LocalProcesses.tail(logFile, 40) +
        "\nNode.js bridge log:\n" +
        bridge.logTail()
    );
  }

  private String health() {
    var request = HttpRequest.newBuilder(URI.create(url() + "/health"))
      .timeout(Duration.ofSeconds(10))
      .GET()
      .build();
    try {
      return httpClient.send(request, HttpResponse.BodyHandlers.ofString()).body();
    } catch (IOException e) {
      return "unreachable: " + e.getClass().getSimpleName();
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException(e);
    }
  }

  private static boolean requiredChecksUp(String health) {
    try {
      var up = new HashSet<String>();
      for (var check : JsonParser.parseString(health).getAsJsonObject().getAsJsonArray("checks")) {
        var object = check.getAsJsonObject();
        if ("UP".equals(object.get("status").getAsString())) {
          up.add(object.get("name").getAsString());
        }
      }
      return up.containsAll(REQUIRED_CHECKS);
    } catch (RuntimeException e) {
      // Not a health report yet, for example while the analyzer starts
      return false;
    }
  }

  @Override
  public void close() {
    httpPort.close();
    if (container != null) {
      try {
        if (container.isRunning()) {
          container.sample("end");
          var result = container.execInContainer("sh", "-c",
            "id; ls -ld /bench/storage /bench/storage/context-items; " +
            "for f in /bench/storage/context-items/*; do test -r \"$f\" || echo unreadable; done");
          System.out.println("SQAA_BENCH storage " + result.getStdout() + result.getStderr());
          var errors = java.util.regex.Pattern.compile("[A-Za-z]+(?:Exception|Error)\\b").matcher(container.getLogs());
          errors.results().map(java.util.regex.MatchResult::group).distinct().forEach(System.out::println);
        }
      } catch (Exception e) {
        System.out.println("SQAA_BENCH diagnostics unavailable " + e.getClass());
      } finally {
        container.close();
      }
    }
    LocalProcesses.stop(process);
    if (bridge != null) {
      bridge.close();
    }
  }
}
