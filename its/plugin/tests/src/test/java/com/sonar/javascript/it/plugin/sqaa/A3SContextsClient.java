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

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sonarsource.sonarqube.agentic.signing.Hkdf;
import com.sonarsource.sonarqube.agentic.signing.RequestSignature;
import com.sonarsource.sonarqube.agentic.signing.RequestSigner;
import com.sonarsource.sonarqube.agentic.signing.SigningKeyId;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.Base64;

/**
 * Minimal client for the private SQAA context API of SonarQube Server ({@code /api/v2/a3s/private/...}).
 *
 * <p>These endpoints accept system-to-system calls only: each request is signed with the {@code agentic-shared} key,
 * which the server derives from its instance secret ({@code sonar.agentic.signing.secretFile}). A user token is not
 * enough. Adapted from the A3S ITs of sonar-enterprise (SonarSource/sonar-enterprise#19970).
 */
final class A3SContextsClient {

  // Server property that points to the instance secret the agentic-shared key is derived from
  static final String SIGNING_SECRET_FILE_PROPERTY = "sonar.agentic.signing.secretFile";

  private static final String PRIVATE_CONTEXTS_PATH =
    "/api/v2/a3s/private/a3s-frontend-context/contexts";

  private static final SecureRandom RANDOM = new SecureRandom();

  private final HttpClient httpClient = HttpClient.newHttpClient();
  private final RequestSigner signer = new RequestSigner();
  private final String baseUrl;
  private final byte[] agenticSharedKey;

  /**
   * @param secretFile the file that the server's {@value #SIGNING_SECRET_FILE_PROPERTY} points to
   */
  A3SContextsClient(String baseUrl, Path secretFile) {
    this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
    this.agenticSharedKey = deriveAgenticSharedKey(secretFile);
  }

  /**
   * The {@code agentic-shared} key, derived exactly as the server does, from the instance secret without trailing
   * line breaks. The SQAA analyzer verifies the server's signed calls with the same key.
   */
  static byte[] deriveAgenticSharedKey(Path secretFile) {
    try {
      var instanceSecret = Files.readString(secretFile).strip();
      return Hkdf.deriveKey(
        instanceSecret.getBytes(StandardCharsets.US_ASCII),
        SigningKeyId.AGENTIC_SHARED
      );
    } catch (IOException e) {
      throw new UncheckedIOException("Cannot read the agentic signing secret " + secretFile, e);
    }
  }

  /**
   * Writes a random instance secret, long enough for the server to accept it, for {@value #SIGNING_SECRET_FILE_PROPERTY}.
   */
  static Path newSigningSecretFile(Path directory) {
    var secret = new byte[Hkdf.MIN_INSTANCE_SECRET_BYTES];
    RANDOM.nextBytes(secret);
    try {
      return Files.write(
        directory.resolve("agentic-instance-secret"),
        Base64.getEncoder().encode(secret)
      );
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  ApiResponse listContexts(String projectId, String branchName) {
    return get(
      PRIVATE_CONTEXTS_PATH +
        "?projectId=" +
        encode(projectId) +
        "&branchName=" +
        encode(branchName)
    );
  }

  ApiResponse getContext(String contextId) {
    return get(PRIVATE_CONTEXTS_PATH + "/" + encode(contextId));
  }

  private ApiResponse get(String pathAndQuery) {
    var uri = URI.create(baseUrl + pathAndQuery);
    // The signature covers the request target as sent, so it is computed from the final, encoded URI
    var target = uri.getRawPath();
    if (uri.getRawQuery() != null) {
      target += "?" + uri.getRawQuery();
    }
    var request = HttpRequest.newBuilder(uri)
      .header(
        RequestSignature.HEADER_NAME,
        signer.sign(SigningKeyId.AGENTIC_SHARED, agenticSharedKey, "GET", target)
      )
      .GET()
      .build();
    try {
      var response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
      return new ApiResponse(uri, response.statusCode(), response.body());
    } catch (IOException e) {
      throw new UncheckedIOException("HTTP call failed: " + uri, e);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException("HTTP call interrupted: " + uri, e);
    }
  }

  private static String encode(String value) {
    return URLEncoder.encode(value, StandardCharsets.UTF_8);
  }

  /** Status code and raw body, parsed to JSON on demand. */
  record ApiResponse(URI uri, int status, String body) {
    JsonObject asObject() {
      return JsonParser.parseString(body).getAsJsonObject();
    }
  }
}
