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

import com.sonarsource.sonarqube.agentic.signing.Hkdf;
import com.sonarsource.sonarqube.agentic.signing.SigningKeyId;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;

/**
 * The signing material that SonarQube Server shares with its system-to-system callers.
 *
 * <p>The server derives the {@code agentic-shared} key from its instance secret
 * ({@value #SECRET_FILE_PROPERTY}). The private SQAA context API checks requests signed with that key, and the SQAA
 * analyzer verifies the server's calls with it.
 */
final class AgenticSigning {

  /** Server property that points to the instance secret the {@code agentic-shared} key is derived from. */
  static final String SECRET_FILE_PROPERTY = "sonar.agentic.signing.secretFile";

  private static final SecureRandom RANDOM = new SecureRandom();

  private AgenticSigning() {}

  /** Writes a random instance secret, long enough for the server to accept it, for {@value #SECRET_FILE_PROPERTY}. */
  static Path newInstanceSecretFile(Path directory) {
    var secret = new byte[Hkdf.MIN_INSTANCE_SECRET_BYTES];
    RANDOM.nextBytes(secret);
    try {
      return Files.write(
        directory.resolve("agentic-instance-secret"),
        Base64.getEncoder().encode(secret)
      ).toAbsolutePath();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  /** The {@code agentic-shared} key, derived as the server does, from the instance secret without line breaks. */
  static byte[] sharedKey(Path secretFile) {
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

  /** Writes the {@code agentic-shared} key in the hexadecimal form the SQAA analyzer reads. */
  static Path writeSharedKeyFile(Path secretFile, Path keyFile) {
    try {
      return Files.writeString(keyFile, HexFormat.of().formatHex(sharedKey(secretFile)));
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
