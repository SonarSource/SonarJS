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
package org.sonar.plugins.javascript.api;

import org.sonar.api.scanner.ScannerSide;
import org.sonarsource.api.sonarlint.SonarLintSide;

@ScannerSide
@SonarLintSide
public interface RulesBundle {
  /**
   * Indicates whether SonarJS should load this bundle.
   *
   * <p>Plugins can make this decision at runtime, for example based on a feature flag or analysis
   * configuration. SonarJS calls this method before {@link #bundlePath()} and skips loading and
   * deploying the archive when it returns {@code false}.
   *
   * @return {@code true} to load this bundle, which is the default
   */
  default boolean isEnabled() {
    return true;
  }

  /**
   *
   * @return Path of the tgz bundle inside the plugin jar, should start with /
   */
  String bundlePath();

  default String bundleKey() {
    return null;
  }

  default String bundleVersion() {
    return null;
  }
}
