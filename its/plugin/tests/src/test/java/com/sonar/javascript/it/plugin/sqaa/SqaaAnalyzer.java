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
import com.sonar.orchestrator.Orchestrator;
import com.sonar.orchestrator.http.HttpMethod;
import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipFile;

/**
 * Runs the SQAA analyzer service next to an IT server, as plain processes, with the SonarJS build under test.
 *
 * <p>The analyzer is the jar that the A3S CI publishes ({@value #JAR_PROPERTY}, set by the {@code sqaa-analyzer}
 * Maven profile). It starts with a JavaScript-only configuration: only the SonarJS plugin under test, only the
 * JavaScript analyzer and no followup analyzers. It reaches SonarJS through a Node bridge started from the same plugin,
 * as the analyzer image does, so that the replay runs the build under test on both the Java and the Node side.
 *
 * <p>The analyzer always configures a .NET sidecar, which is not started here. Its health therefore stays DOWN, so the
 * analyzer is ready when the checks that a JavaScript analysis needs are UP.
 */
public final class SqaaAnalyzer implements AutoCloseable {

  /** System property with the path of the analyzer jar. The analyzer is only used when it is set. */
  public static final String JAR_PROPERTY = "sqaa.analyzer.jar";

  private static final String JAVASCRIPT_ANALYZER =
    "com.sonarsource.a3s.analyzer.javascript.JavaScriptA3SAnalyzer";
  private static final String NO_CONTEXT_ANALYZER =
    "com.sonarsource.analysisasaservice.common.a3s.NoContextA3SAnalyzer";
  private static final String NODE_BUNDLE = "sonarjs-1.0.0.tgz";

  /** The health checks that a JavaScript analysis needs; the .NET check ({@code runtime-services}) is not one. */
  private static final Set<String> REQUIRED_CHECKS = Set.of(
    "storage",
    "sonarjs-lease",
    "sonarqube-connectivity"
  );
  private static final Duration START_TIMEOUT = Duration.ofMinutes(3);

  private final Path jar;
  private final Path workDir;
  private final int httpPort = findOpenPort();
  private final int grpcPort = findOpenPort();
  private final int nodePort = findOpenPort();
  private final HttpClient httpClient = HttpClient.newHttpClient();

  // Null until start() starts them
  private Process node;
  private Process analyzer;
  private A3SAnalysesClient analyses;

  SqaaAnalyzer(Path workDir) {
    this.jar = Path.of(System.getProperty(JAR_PROPERTY)).toAbsolutePath();
    this.workDir = workDir.toAbsolutePath();
  }

  /** Whether the analyzer jar is available, i.e. whether the {@code sqaa-analyzer} Maven profile is active. */
  public static boolean isAvailable() {
    var path = System.getProperty(JAR_PROPERTY);
    return path != null && !path.isBlank() && Files.isRegularFile(Path.of(path));
  }

  /** The base URL the server forwards agentic analyses to ({@code sonar.vortex.analysis.url}). */
  String url() {
    return "http://localhost:" + httpPort;
  }

  /**
   * @param orchestrator the started IT server, which the analyzer calls back to restore the context
   * @param pluginJar the SonarJS plugin jar under test
   * @param signingSecretFile the server's instance secret, to verify the server's signed calls
   * @param storageDir the server's FILESYSTEM context storage, which the analyzer restores the context from
   */
  void start(Orchestrator orchestrator, Path pluginJar, Path signingSecretFile, Path storageDir) {
    var sonarQubeUrl = orchestrator.getServer().getUrl();
    try {
      Files.createDirectories(workDir);
      node = startNode(pluginJar);
      analyzer = startAnalyzer(sonarQubeUrl, pluginJar, signingSecretFile, storageDir);
      waitUntilReady();
      analyses = new A3SAnalysesClient(orchestrator, newUserToken(orchestrator));
    } catch (IOException e) {
      close();
      throw new UncheckedIOException(e);
    } catch (RuntimeException e) {
      close();
      throw e;
    }
  }

  /**
   * Runs an agentic analysis of one file through the IT server, which forwards it to this analyzer. The analyzer
   * restores the latest context recorded for the branch and replays it.
   */
  public AgenticAnalysis analyze(
    String projectKey,
    String branchName,
    String path,
    String content
  ) {
    var response = analyses.createAnalysis(
      new A3SAnalysesClient.AnalysisRequest(
        projectKey,
        branchName,
        List.of(A3SAnalysesClient.AnalysisFile.mainFile(path, content))
      )
    );
    if (response.status() != 201) {
      return new AgenticAnalysis(response.status(), response.rawBody(), List.of(), List.of());
    }
    var analysis = response.analysis();
    return new AgenticAnalysis(
      response.status(),
      response.rawBody(),
      analysis.ruleKeys(),
      analysis
        .errors()
        .stream()
        .map(error -> error.code() + ": " + error.message())
        .toList()
    );
  }

  /** The outcome of {@link #analyze}: the raw body is kept so that a failed assertion can quote it. */
  public record AgenticAnalysis(
    int status,
    String rawBody,
    List<String> ruleKeys,
    List<String> errors
  ) {}

  private static String newUserToken(Orchestrator orchestrator) {
    var body = orchestrator
      .getServer()
      .newHttpCall("api/user_tokens/generate")
      .setMethod(HttpMethod.POST)
      .setAdminCredentials()
      .setParam("name", "sqaa-analysis-" + System.nanoTime())
      .execute()
      .getBodyAsString();
    return JsonParser.parseString(body).getAsJsonObject().get("token").getAsString();
  }

  /** The analyzer log, to check how it handled the context. */
  public String log() {
    try {
      return Files.readString(workDir.resolve("analyzer.log"), StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private Process startNode(Path pluginJar) throws IOException {
    var nodeDir = workDir.resolve("js-analyzer");
    Files.createDirectories(nodeDir);
    var bundle = nodeDir.resolve(NODE_BUNDLE);
    try (var zip = new ZipFile(pluginJar.toFile())) {
      var entry = zip.getEntry(NODE_BUNDLE);
      if (entry == null) {
        throw new IllegalStateException(NODE_BUNDLE + " not found in " + pluginJar);
      }
      try (var in = zip.getInputStream(entry)) {
        Files.copy(in, bundle, StandardCopyOption.REPLACE_EXISTING);
      }
    }
    run(nodeDir, "/usr/bin/tar", "-xzf", NODE_BUNDLE);
    return new ProcessBuilder(
      findExecutable("node").toString(),
      "--max-old-space-size=1200",
      "package/bin/server.cjs",
      Integer.toString(nodePort),
      "localhost"
    )
      .directory(nodeDir.toFile())
      .redirectErrorStream(true)
      .redirectOutput(workDir.resolve("node.log").toFile())
      .start();
  }

  private Process startAnalyzer(
    String sonarQubeUrl,
    Path pluginJar,
    Path signingSecretFile,
    Path storageDir
  ) throws IOException {
    var config = workDir.resolve("javascript-only.yml");
    Files.writeString(
      config,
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
        "  context-items-folder: " + Files.createDirectories(workDir.resolve("context-items")),
        ""
      )
    );
    var keyFile = workDir.resolve("agentic-shared.key");
    Files.writeString(
      keyFile,
      HexFormat.of().formatHex(A3SContextsClient.deriveAgenticSharedKey(signingSecretFile))
    );

    var java = Path.of(System.getProperty("java.home"), "bin", "java").toString();
    var builder = new ProcessBuilder(
      java,
      "-Dtree-sitter-lib=" + Files.createDirectories(workDir.resolve("tree-sitter")),
      "-jar",
      jar.toString(),
      "--spring.config.additional-location=file:" + config,
      "--server.port=" + httpPort,
      "--spring.grpc.server.port=" + grpcPort
    )
      .directory(workDir.toFile())
      .redirectErrorStream(true)
      .redirectOutput(workDir.resolve("analyzer.log").toFile());
    Map<String, String> env = builder.environment();
    env.putAll(
      Map.of(
        "SPRING_PROFILES_ACTIVE",
        "mutualized,server",
        "SONARJS_EXISTING_NODE_PROCESS_PORT",
        Integer.toString(nodePort),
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
    return builder.start();
  }

  private void waitUntilReady() {
    var deadline = Instant.now().plus(START_TIMEOUT);
    var lastHealth = "";
    while (Instant.now().isBefore(deadline)) {
      if (analyzer != null && !analyzer.isAlive()) {
        throw new IllegalStateException(
          "The SQAA analyzer exited with code " + analyzer.exitValue() + ":\n" + tail(log())
        );
      }
      lastHealth = health();
      if (requiredChecksUp(lastHealth)) {
        return;
      }
      sleep(Duration.ofSeconds(2));
    }
    throw new IllegalStateException(
      "The SQAA analyzer was not ready within " +
        START_TIMEOUT +
        ". Health: " +
        lastHealth +
        "\n" +
        tail(log())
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
      var checks = JsonParser.parseString(health).getAsJsonObject().getAsJsonArray("checks");
      List<String> up = new ArrayList<>();
      for (var check : checks) {
        var object = check.getAsJsonObject();
        if ("UP".equals(object.get("status").getAsString())) {
          up.add(object.get("name").getAsString());
        }
      }
      return up.containsAll(REQUIRED_CHECKS);
    } catch (RuntimeException e) {
      // Not JSON yet, for example while the analyzer starts
      return false;
    }
  }

  private static String tail(String log) {
    var lines = log.lines().toList();
    return String.join("\n", lines.subList(Math.max(0, lines.size() - 40), lines.size()));
  }

  private static void run(Path directory, String... command) throws IOException {
    var process = new ProcessBuilder(command).directory(directory.toFile()).inheritIO().start();
    try {
      if (!process.waitFor(2, TimeUnit.MINUTES) || process.exitValue() != 0) {
        throw new IllegalStateException("Command failed: " + String.join(" ", command));
      }
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException(e);
    }
  }

  /** The executable the CI job provides, for example the Node.js version that mise selects for the job. */
  private static Path findExecutable(String name) {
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

  private static void sleep(Duration duration) {
    try {
      Thread.sleep(duration.toMillis());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException(e);
    }
  }

  private static int findOpenPort() {
    try (var socket = new ServerSocket(0)) {
      return socket.getLocalPort();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  @Override
  public void close() {
    for (var process : new Process[] { analyzer, node }) {
      if (process == null) {
        continue;
      }
      process.destroy();
      try {
        if (!process.waitFor(30, TimeUnit.SECONDS)) {
          process.destroyForcibly();
        }
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        process.destroyForcibly();
      }
    }
  }
}
