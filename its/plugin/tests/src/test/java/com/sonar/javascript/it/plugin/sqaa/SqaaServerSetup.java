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

import com.sonar.orchestrator.Orchestrator;
import com.sonar.orchestrator.container.Edition;
import com.sonar.orchestrator.junit5.OrchestratorExtensionBuilder;
import java.nio.file.Path;

/**
 * Makes an IT server grant SQAA context collection. Call {@link #configure} on the server builder, start the server,
 * then {@link #connect} to it to get the checks.
 */
public final class SqaaServerSetup {

  private final Path storageDir;
  private final Path signingSecretFile;
  // Null when the analyzer jar is not available
  private final SqaaAnalyzer analyzer;

  /**
   * @param storageDir where the server stores the SQAA context items uploaded by the scanner
   * @param secretDir where to write the instance secret the server derives the key of the signed private SQAA context
   * API from
   */
  public SqaaServerSetup(Path storageDir, Path secretDir) {
    this(storageDir, secretDir, null);
  }

  /**
   * @param analyzerDir where to run the SQAA analyzer, when {@link SqaaAnalyzer#isAvailable()}. The server then
   * forwards its agentic analyses to it.
   */
  public SqaaServerSetup(Path storageDir, Path secretDir, Path analyzerDir) {
    this.storageDir = storageDir.toAbsolutePath();
    this.signingSecretFile = A3SContextsClient.newSigningSecretFile(secretDir).toAbsolutePath();
    this.analyzer =
      analyzerDir != null && SqaaAnalyzer.isAvailable() ? new SqaaAnalyzer(analyzerDir) : null;
  }

  public OrchestratorExtensionBuilder configure(OrchestratorExtensionBuilder builder) {
    if (analyzer != null) {
      // Written to sonar.properties at install, before the analyzer starts, so its port is reserved up front
      builder.setServerProperty("sonar.vortex.analysis.url", analyzer.url());
    }
    return builder
      // SQAA context collection needs the Agentic Analysis entitlement, which only a LicenseSpring license gives.
      // The LicenseSpring license is valid for the Enterprise distribution only, not for ENTERPRISE_LW.
      // Orchestrator still removes the bundled plugins, so the bundled JavaScript analyzer is not loaded.
      .setEdition(Edition.ENTERPRISE)
      .activateLicenseSpringLicense()
      // The context items are stored in S3 by default, which needs AWS credentials. Store them locally instead.
      .setServerProperty("sonar.agentic.storage.type", "FILESYSTEM")
      .setServerProperty("sonar.agentic.storage.filesystem.base-dir", storageDir.toString())
      // Lets SqaaContextVerifier sign its calls to the private SQAA context API, as system-to-system callers do
      .setServerProperty(
        A3SContextsClient.SIGNING_SECRET_FILE_PROPERTY,
        signingSecretFile.toString()
      );
  }

  /**
   * Starts the SQAA analyzer next to the started server, with the SonarJS plugin under test.
   *
   * @return the analyzer, or null when its jar is not available
   */
  public SqaaAnalyzer startAnalyzer(Orchestrator orchestrator, Path pluginJar) {
    if (analyzer != null) {
      analyzer.start(orchestrator, pluginJar, signingSecretFile, storageDir);
    }
    return analyzer;
  }

  /**
   * @param orchestrator the started server, configured with {@link #configure}
   */
  public SqaaContextCollection connect(Orchestrator orchestrator) {
    return new SqaaContextCollection(
      new SqaaContextVerifier(orchestrator, signingSecretFile, storageDir)
    );
  }
}
