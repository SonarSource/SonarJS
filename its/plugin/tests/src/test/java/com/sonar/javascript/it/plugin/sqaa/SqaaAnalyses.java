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
import java.util.List;

/**
 * Agentic analyses through an IT server. The server forwards them to its SQAA analyzer, which restores the latest
 * context recorded for the branch and replays it. This only talks to the server, so it does not depend on how the
 * analyzer runs.
 */
public final class SqaaAnalyses {

  private final A3SAnalysesClient client;

  SqaaAnalyses(Orchestrator orchestrator) {
    this.client = new A3SAnalysesClient(orchestrator, newUserToken(orchestrator));
  }

  /** Runs an agentic analysis of one main file of {@code branchName}. */
  public Result analyze(String projectKey, String branchName, String path, String content) {
    long start = System.nanoTime();
    var response = client.createAnalysis(
      new A3SAnalysesClient.AnalysisRequest(
        projectKey,
        branchName,
        List.of(A3SAnalysesClient.AnalysisFile.mainFile(path, content))
      )
    );
    System.out.println("SQAA_BENCH request_ms=" + (System.nanoTime() - start) / 1_000_000);
    if (response.status() != 201) {
      return new Result(response.status(), response.rawBody(), List.of(), List.of());
    }
    var analysis = response.analysis();
    return new Result(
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

  /** The outcome of an analysis. The raw body is kept so that a failed assertion can quote it. */
  public record Result(int status, String rawBody, List<String> ruleKeys, List<String> errors) {}

  // Unlike the private context API, the analysis API accepts user calls
  private static String newUserToken(Orchestrator orchestrator) {
    var body = orchestrator
      .getServer()
      .newHttpCall("api/user_tokens/generate")
      .setMethod(HttpMethod.POST)
      .setAdminCredentials()
      .setParam("name", "sqaa-analyses-" + System.nanoTime())
      .execute()
      .getBodyAsString();
    return JsonParser.parseString(body).getAsJsonObject().get("token").getAsString();
  }
}
