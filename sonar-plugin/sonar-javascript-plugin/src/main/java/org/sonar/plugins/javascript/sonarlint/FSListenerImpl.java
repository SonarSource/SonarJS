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
package org.sonar.plugins.javascript.sonarlint;

import java.util.HashSet;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.sonarsource.api.sonarlint.SonarLintSide;
import org.sonarsource.sonarlint.plugin.api.module.file.ModuleFileEvent;
import org.sonarsource.sonarlint.plugin.api.module.file.ModuleFileListener;

@SonarLintSide(lifespan = SonarLintSide.MODULE)
public class FSListenerImpl implements FSListener, ModuleFileListener {

  private static final Logger LOG = LoggerFactory.getLogger(FSListenerImpl.class);

  private Set<String> changedPaths = new HashSet<>();

  @Override
  public synchronized Set<String> drainChangedPaths() {
    var result = changedPaths;
    changedPaths = new HashSet<>();
    return result;
  }

  @Override
  public synchronized void process(ModuleFileEvent moduleFileEvent) {
    var filename = moduleFileEvent.getTarget().absolutePath();
    LOG.debug("Processing file event {} with event {}", filename, moduleFileEvent.getType());
    changedPaths.add(filename);
  }
}
