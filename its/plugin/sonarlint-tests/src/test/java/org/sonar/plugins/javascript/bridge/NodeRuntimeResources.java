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

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.sonar.plugins.javascript.bridge.EmbeddedNode.Platform;
import org.sonarsource.sonarlint.core.plugin.commons.sonarapi.MapSettings;

public final class NodeRuntimeResources {

  private NodeRuntimeResources() {}

  public static List<String> currentPlatformPaths() {
    var platform = currentPlatform();
    return List.of(platform.versionResourcePath(), platform.archiveResourcePath());
  }

  public static Path executablePath() {
    var platform = currentPlatform();
    return Path.of(platform.versionResourcePath()).resolveSibling(platform.binary());
  }

  private static Platform currentPlatform() {
    var platform = Platform.detect(new Environment(new MapSettings(Map.of()).asConfig()));
    if (platform == Platform.UNSUPPORTED) {
      throw new IllegalStateException("No embedded Node.js runtime for this platform");
    }
    return platform;
  }
}
