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
package org.sonar.plugins.javascript.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.sonar.api.batch.fs.InputFile;
import com.sonarsource.scanner.engine.sensor.test.fixtures.TestInputFileBuilder;
import org.sonar.api.testfixtures.log.LogTesterJUnit5;
import org.sonar.plugins.javascript.TypeScriptLanguage;
import org.sonar.plugins.javascript.sonarlint.FSListenerImpl;
import org.sonarsource.sonarlint.plugin.api.module.file.ModuleFileEvent;

class FSListenerTest {

  @RegisterExtension
  public LogTesterJUnit5 logTester = new LogTesterJUnit5();

  private FSListenerImpl fsListener;

  @TempDir
  Path baseDir;

  @BeforeEach
  void setUp() {
    fsListener = new FSListenerImpl();
  }

  @ParameterizedTest
  @EnumSource(ModuleFileEvent.Type.class)
  void should_drain_each_changed_path_once_per_module(ModuleFileEvent.Type operationType) {
    var otherModule = new FSListenerImpl();
    var file = prepareFile("file.ts");
    var fileEvent = mock(ModuleFileEvent.class);
    when(fileEvent.getTarget()).thenReturn(file);
    when(fileEvent.getType()).thenReturn(operationType);
    fsListener.process(fileEvent);
    fsListener.process(fileEvent);
    otherModule.process(fileEvent);

    assertThat(fsListener.drainChangedPaths()).containsExactly(file.absolutePath());
    assertThat(fsListener.drainChangedPaths()).isEmpty();
    assertThat(otherModule.drainChangedPaths()).containsExactly(file.absolutePath());

    fsListener.process(fileEvent);
    assertThat(fsListener.drainChangedPaths()).containsExactly(file.absolutePath());
  }

  private InputFile prepareFile(String filename) {
    return TestInputFileBuilder.create(baseDir.toString(), filename)
      .setLanguage(TypeScriptLanguage.KEY)
      .build();
  }
}
