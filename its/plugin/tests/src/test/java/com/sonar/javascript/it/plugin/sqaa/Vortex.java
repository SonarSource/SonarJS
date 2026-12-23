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
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import org.testcontainers.Testcontainers;
import org.testcontainers.containers.BindMode;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;

final class Vortex extends GenericContainer<Vortex> {
  private static final String PLUGIN = "/analysis/sonar-javascript-plugin.jar";
  private static final String BRIDGE = "/analysis/js-analyzer";
  private static final String ENTRY = "/package/bin/server.cjs";

  Vortex(int port, String server, Path plugin, Path bridge, Path key, Path storage) throws IOException {
    super("sonarsource/sonar-vortex:2026.6.0");
    // JUnit creates a private directory. The image runs under a different UID in rootless Docker.
    System.out.println("SQAA_BENCH storage before=" + Files.getPosixFilePermissions(storage));
    Files.setPosixFilePermissions(storage, java.nio.file.attribute.PosixFilePermissions.fromString("rwxr-x---"));
    int sqPort = URI.create(server).getPort();
    Testcontainers.exposeHostPorts(sqPort);
    addFixedExposedPort(port, 8080);
    withAccessToHost(true);
    withEnv("VORTEX_ANALYSIS_SONARQUBE_URL", "http://host.testcontainers.internal:" + sqPort);
    withEnv("AGENTIC_ORCHESTRATOR_SIGNING_KEY_PATH", "/bench/key");
    if ("js".equals(System.getenv("SQAA_MODE"))) {
      Path config = Files.writeString(bridge.resolveSibling("js-only.yml"), """
        analysis:
          a3s-analyzers:
            - com.sonarsource.analysisasaservice.common.a3s.NoContextA3SAnalyzer
            - com.sonarsource.a3s.analyzer.javascript.JavaScriptA3SAnalyzer
          plugins:
            - path: /analysis/sonar-javascript-plugin.jar
          followups: []
        """);
      withFileSystemBind(config.toString(), "/bench/js-only.yml", BindMode.READ_ONLY);
      withEnv("SPRING_CONFIG_ADDITIONAL_LOCATION", "file:/bench/js-only.yml");
    }
    withEnv("JDK_JAVA_OPTIONS", "-Xlog:class+load=info:file=/tmp/bench-classes.log");
    withEnv("SONAR_AGENTIC_STORAGE_TYPE", "FILESYSTEM");
    withEnv("SONAR_AGENTIC_STORAGE_FILESYSTEM_BASE_DIR", "/bench/storage");
    withFileSystemBind(plugin.toAbsolutePath().toString(), PLUGIN, BindMode.READ_ONLY);
    withFileSystemBind(bridge.toAbsolutePath().toString(), BRIDGE, BindMode.READ_ONLY);
    withFileSystemBind(key.toString(), "/bench/key", BindMode.READ_ONLY);
    withFileSystemBind(storage.toString(), "/bench/storage", BindMode.READ_ONLY);
    withCreateContainerCmdModifier(cmd -> cmd.getHostConfig().withGroupAdd(java.util.List.of("0")));
    waitingFor(Wait.forHttp("/health").forPort(8080).forStatusCode(200)
      .withStartupTimeout(Duration.ofMinutes(3)));
  }

  void sample(String phase) {
    try {
      var metrics = execInContainer("sh", "-c", """
        echo packaged=$(ls /analysis/*plugin.jar | wc -l)
        echo classes=$(wc -l < /tmp/bench-classes.log)
        echo plugin_sources=$(grep -oE '[a-zA-Z0-9._-]+plugin[.]jar' /tmp/bench-classes.log | sort -u | wc -l)
        grep -E '^VmRSS:' /proc/1/status
        cat /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.peak
        grep -E 'usage_usec|nr_throttled|throttled_usec' /sys/fs/cgroup/cpu.stat
        """);
      System.out.println("SQAA_BENCH " + phase + " " + metrics.getStdout().replace('\n', ' '));
    } catch (Exception e) {
      System.out.println("SQAA_BENCH metric unavailable " + e.getClass());
    }
  }

  void verify(Path plugin, Path bridge) throws IOException {
    verifyFile(plugin, PLUGIN);
    verifyFile(bridge.resolve(ENTRY.substring(1)), BRIDGE + ENTRY);
    System.out.println("SQAA_BENCH verified candidate plugin and bridge");
  }

  private void verifyFile(Path source, String target) throws IOException {
    boolean same = copyFileFromContainer(target, stream -> {
      try (var input = Files.newInputStream(source)) {
        return java.util.Arrays.equals(input.readAllBytes(), stream.readAllBytes());
      }
    });
    if (!same) throw new IOException("Candidate mismatch at " + target);
  }
}
