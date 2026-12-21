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

import com.google.gson.Gson;
import com.sonar.orchestrator.Orchestrator;
import com.sonar.orchestrator.http.HttpMethod;
import java.time.Duration;
import java.util.List;

/**
 * Minimal client for the public SQAA analysis API of SonarQube Server ({@code api/v2/a3s/analyses}). The server
 * forwards each analysis to the SQAA analyzer, which restores the context and replays it. Adapted from the A3S ITs of
 * sonar-enterprise (SonarSource/sonar-enterprise#19970).
 */
final class A3SAnalysesClient {

  // A cold analyzer is slow, but a stalled analyzer must fail the IT, not block it
  private static final Duration REQUEST_TIMEOUT = Duration.ofMinutes(5);
  private static final Gson GSON = new Gson();

  private final Orchestrator orchestrator;
  private final String token;

  /**
   * @param token a user token of the IT server: unlike the private context API, this endpoint accepts user calls
   */
  A3SAnalysesClient(Orchestrator orchestrator, String token) {
    this.orchestrator = orchestrator;
    this.token = token;
  }

  ApiResponse createAnalysis(AnalysisRequest request) {
    var response = orchestrator
      .getServer()
      .newHttpCall("api/v2/a3s/analyses")
      .setMethod(HttpMethod.POST)
      .setHeader("Authorization", "Bearer " + token)
      .setBody(GSON.toJson(request), "application/json")
      .setTimeoutMs(REQUEST_TIMEOUT.toMillis())
      .executeUnsafely();
    return new ApiResponse(response.getCode(), response.getBodyAsString());
  }

  /** {@code DEEP} keeps the security rule repositories in the active rules, as the A3S e2e suites do. */
  record AnalysisRequest(
    String projectKey,
    String branchName,
    String analysisDepth,
    List<AnalysisFile> files
  ) {
    AnalysisRequest(String projectKey, String branchName, List<AnalysisFile> files) {
      this(projectKey, branchName, "DEEP", files);
    }
  }

  record AnalysisFile(String path, String content, String scope) {
    static AnalysisFile mainFile(String path, String content) {
      return new AnalysisFile(path, content, "MAIN");
    }
  }

  /** Status code and raw body: a failed assertion quotes what the server answered. */
  record ApiResponse(int status, String rawBody) {
    Analysis analysis() {
      return GSON.fromJson(rawBody, Analysis.class);
    }
  }

  record Analysis(String id, List<Issue> issues, List<AnalysisError> errors) {
    @Override
    public List<AnalysisError> errors() {
      return errors == null ? List.of() : errors;
    }

    List<String> ruleKeys() {
      return issues == null ? List.of() : issues.stream().map(Issue::rule).toList();
    }
  }

  record Issue(String filePath, String message, String rule) {}

  record AnalysisError(String code, String message) {}
}
