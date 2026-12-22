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

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sonar.orchestrator.Orchestrator;
import com.sonar.orchestrator.build.BuildResult;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Checks that SonarQube Server registered the SQAA context that a scan recorded locally: under the right project,
 * branch, analysis and kind, with the expected items, hashes and metadata, and with the items present in storage.
 *
 * <p>The checks are generic. The caller supplies what is analyzer-specific: the context kind, the recorded files per
 * item ID, and the metadata checks. This covers collection and registration only, not the replay of the context.
 *
 * <p>The server must use the {@code FILESYSTEM} agentic storage, which stores each item under
 * {@code context-items/<sha256>}, and sign private requests with {@link A3SContextsClient#SIGNING_SECRET_FILE_PROPERTY}.
 */
final class SqaaContextVerifier {

  // Logged by the scanner: "More about the report processing at http://.../api/ce/task?id=<task ID>"
  private static final Pattern CE_TASK_ID = Pattern.compile("/api/ce/task\\?id=([\\w-]+)");

  private static final Duration CE_QUEUE_TIMEOUT = Duration.ofMinutes(2);

  private final Orchestrator orchestrator;
  private final A3SContextsClient client;
  private final Path storageDir;

  SqaaContextVerifier(Orchestrator orchestrator, Path signingSecretFile, Path storageDir) {
    this.orchestrator = orchestrator;
    this.client = new A3SContextsClient(orchestrator.getServer().getUrl(), signingSecretFile);
    this.storageDir = storageDir;
  }

  /**
   * @param branchName the branch name, or the pull request key for a pull request analysis
   * @param recordedItems the file the scanner recorded for each expected item ID
   * @param metadataChecks checks on the context metadata, parsed from its JSON string
   */
  void assertContextRegistered(
    BuildResult buildResult,
    String projectKey,
    String branchName,
    String kind,
    Map<String, Path> recordedItems,
    Consumer<JsonObject> metadataChecks
  ) {
    // The report of the scan, and the context uploads, are processed by Compute Engine tasks
    waitForCeQueueEmpty();

    var context = findContext(projectKey, branchName, kind);
    assertThat(context.get("analysisId").getAsString())
      .as("analysisId of the %s context: the CE task of the report of this scan", kind)
      .isEqualTo(ceTaskId(buildResult));
    assertThat(context.get("kind").getAsString()).isEqualTo(kind);

    var registeredItems = context
      .getAsJsonArray("items")
      .asList()
      .stream()
      .map(JsonElement::getAsJsonObject)
      .collect(Collectors.toMap(item -> item.get("id").getAsString(), item -> item));
    assertThat(registeredItems.keySet())
      .as("item IDs of the %s context", kind)
      .containsExactlyInAnyOrderElementsOf(recordedItems.keySet());
    recordedItems.forEach((itemId, recordedFile) ->
      assertItem(kind, itemId, registeredItems.get(itemId), recordedFile)
    );

    metadataChecks.accept(
      JsonParser.parseString(context.get("metadata").getAsString()).getAsJsonObject()
    );
  }

  private JsonObject findContext(String projectKey, String branchName, String kind) {
    var listResponse = client.listContexts(projectId(projectKey), branchName);
    assertThat(listResponse.status())
      .as("GET %s: %s", listResponse.uri(), listResponse.body())
      .isEqualTo(200);
    var contextIds = listResponse
      .asObject()
      .getAsJsonArray("contexts")
      .asList()
      .stream()
      .map(JsonElement::getAsJsonObject)
      .filter(context -> kind.equals(context.get("kind").getAsString()))
      .map(context -> context.get("id").getAsString())
      .toList();
    assertThat(contextIds)
      .as(
        "%s contexts of project %s, branch %s: %s",
        kind,
        projectKey,
        branchName,
        listResponse.body()
      )
      .hasSize(1);

    var contextResponse = client.getContext(contextIds.get(0));
    assertThat(contextResponse.status())
      .as("GET %s: %s", contextResponse.uri(), contextResponse.body())
      .isEqualTo(200);
    return contextResponse.asObject();
  }

  private void assertItem(String kind, String itemId, JsonObject item, Path recordedFile) {
    var sha256 = sha256(recordedFile);
    assertThat(item.get("sha256").getAsString())
      .as(
        "sha256 of item %s of the %s context, against the recorded %s",
        itemId,
        kind,
        recordedFile
      )
      .isEqualTo(sha256);
    var missing = item.get("missing");
    assertThat(missing != null && !missing.isJsonNull() && missing.getAsBoolean())
      .as("item %s of the %s context is missing on the server", itemId, kind)
      .isFalse();
    var stored = storageDir.resolve("context-items").resolve(sha256);
    if ("image".equals(System.getenv("SQAA_VARIANT"))) {
      try {
        for (var path : java.util.List.of(storageDir, stored.getParent(), stored)) {
          var permissions = Files.getPosixFilePermissions(path);
          permissions.add(java.nio.file.attribute.PosixFilePermission.GROUP_READ);
          if (Files.isDirectory(path)) permissions.add(java.nio.file.attribute.PosixFilePermission.GROUP_EXECUTE);
          Files.setPosixFilePermissions(path, permissions);
        }
      } catch (java.io.IOException e) {
        throw new java.io.UncheckedIOException(e);
      }
    }
    assertThat(stored)
      .as("stored file of item %s of the %s context", itemId, kind)
      .isRegularFile();
  }

  /**
   * The project ID the context API expects is the UUID of the project entity, which no public web service returns.
   */
  private String projectId(String projectKey) {
    try (
      var connection = orchestrator.getDatabase().openConnection();
      var statement = connection.prepareStatement("select uuid from projects where kee = ?")
    ) {
      statement.setString(1, projectKey);
      try (var resultSet = statement.executeQuery()) {
        if (resultSet.next()) {
          return resultSet.getString(1);
        }
      }
      throw new IllegalStateException("No project entity found for key " + projectKey);
    } catch (SQLException e) {
      throw new IllegalStateException("Could not read the UUID of project " + projectKey, e);
    }
  }

  private void waitForCeQueueEmpty() {
    var deadline = Instant.now().plus(CE_QUEUE_TIMEOUT);
    while (true) {
      var status = JsonParser.parseString(
        orchestrator
          .getServer()
          .newHttpCall("api/ce/activity_status")
          .setAdminCredentials()
          .execute()
          .getBodyAsString()
      ).getAsJsonObject();
      if (status.get("pending").getAsInt() == 0 && status.get("inProgress").getAsInt() == 0) {
        return;
      }
      if (Instant.now().isAfter(deadline)) {
        throw new IllegalStateException(
          "Compute Engine queue not empty after " + CE_QUEUE_TIMEOUT + ": " + status
        );
      }
      try {
        Thread.sleep(500);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw new IllegalStateException("Interrupted while waiting for the Compute Engine", e);
      }
    }
  }

  private static String ceTaskId(BuildResult buildResult) {
    List<String> taskIds = CE_TASK_ID.matcher(buildResult.getLogs())
      .results()
      .map(match -> match.group(1))
      .distinct()
      .toList();
    assertThat(taskIds).as("CE task of the report, in the scanner log").hasSize(1);
    return taskIds.get(0);
  }

  static String sha256(Path file) {
    try {
      var digest = MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file));
      return HexFormat.of().formatHex(digest);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }
}
