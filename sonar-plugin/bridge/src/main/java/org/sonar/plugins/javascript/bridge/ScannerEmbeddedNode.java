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
package org.sonar.plugins.javascript.bridge;

import static org.sonarsource.api.sonarlint.SonarLintSide.INSTANCE;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import javax.annotation.Nullable;
import org.sonar.api.scanner.ResourceFetcher;
import org.sonar.api.scanner.ScannerSide;
import org.sonar.plugins.javascript.nodejs.ProcessWrapper;
import org.sonarsource.api.sonarlint.SonarLintSide;

/**
 * The scanner and IDE fetch the embedded Node.js runtime on demand through {@link ResourceFetcher}.
 */
@ScannerSide
@SonarLintSide(lifespan = INSTANCE)
public class ScannerEmbeddedNode extends EmbeddedNode {

  private static final String PLUGIN_KEY = "javascript";

  @Nullable
  private final ResourceFetcher resourceFetcher;

  /**
   * Used by scanner engines that provide no {@link ResourceFetcher} (e.g. the light SQAA engine): no embedded
   * runtime is available and the host Node.js is used.
   */
  public ScannerEmbeddedNode(ProcessWrapper processWrapper, Environment env) {
    this(processWrapper, env, null);
  }

  public ScannerEmbeddedNode(
    ProcessWrapper processWrapper,
    Environment env,
    @Nullable ResourceFetcher resourceFetcher
  ) {
    super(processWrapper, env);
    this.resourceFetcher = resourceFetcher;
  }

  @Override
  protected InputStream openResource(String resourcePath) throws IOException {
    if (resourceFetcher == null) {
      return null;
    }
    return Files.newInputStream(resourceFetcher.fetch(PLUGIN_KEY, resourcePath));
  }
}
