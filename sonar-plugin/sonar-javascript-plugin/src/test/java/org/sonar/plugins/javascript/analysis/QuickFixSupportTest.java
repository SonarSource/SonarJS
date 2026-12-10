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
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.sonar.api.batch.fs.InputFile;
import org.sonar.scanner.plugin.api.impl.fs.DefaultFileSystem;
import org.sonar.api.batch.rule.CheckFactory;
import org.sonar.scanner.plugin.api.impl.rule.ActiveRulesBuilder;
import org.sonar.scanner.plugin.api.impl.rule.DefaultActiveRules;
import org.sonar.scanner.plugin.api.impl.rule.NewActiveRule;
import org.sonar.api.batch.sensor.internal.SensorStorage;
import org.sonar.scanner.plugin.api.impl.config.MapSettings;
import org.sonar.api.issue.NoSonarFilter;
import org.sonar.api.measures.FileLinesContextFactory;
import org.sonar.api.rule.RuleKey;
import org.sonar.api.scanner.HostPlatform;
import org.sonar.api.utils.Version;
import org.sonar.css.CssRules;
import org.sonar.plugins.javascript.analyzeproject.grpc.AnalysisLanguage;
import org.sonar.plugins.javascript.analyzeproject.grpc.Issue;
import org.sonar.plugins.javascript.analyzeproject.grpc.IssueLocation;
import org.sonar.plugins.javascript.analyzeproject.grpc.Metrics;
import org.sonar.plugins.javascript.analyzeproject.grpc.ProjectAnalysisFileResult;
import org.sonar.plugins.javascript.analyzeproject.grpc.QuickFix;
import org.sonar.plugins.javascript.analyzeproject.grpc.QuickFixEdit;
import org.sonarsource.sonarlint.core.analysis.api.ClientInputFile;
import org.sonarsource.sonarlint.core.analysis.container.analysis.filesystem.SonarLintInputFile;
import org.sonarsource.sonarlint.core.analysis.container.analysis.filesystem.SonarLintInputProject;
import org.sonarsource.sonarlint.core.analysis.sonarapi.DefaultSensorContext;
import org.sonarsource.sonarlint.core.analysis.sonarapi.DefaultSonarLintIssue;
import org.sonarsource.sonarlint.core.commons.progress.ProgressMonitor;
import org.sonarsource.sonarlint.core.plugin.commons.sonarapi.SonarLintRuntimeImpl;

class QuickFixSupportTest {

  @TempDir
  Path baseDir;

  SonarLintInputFile inputFile;
  SensorStorage sensorStorage;
  JsTsChecks checks;
  DefaultActiveRules activeRules;
  AnalysisProcessor analysisProcessor;

  @BeforeEach
  void setUp() {
    var mock = mock(ClientInputFile.class);
    when(mock.relativePath()).thenReturn("file.js");
    inputFile = new SonarLintInputFile(mock, i -> null);
    inputFile.setType(InputFile.Type.MAIN);
    var activeRule = new NewActiveRule.Builder()
      .setRuleKey(RuleKey.of("javascript", "S1116"))
      .build();
    activeRules = new ActiveRulesBuilder().addRule(activeRule).build();
    checks = new JsTsChecks(new CheckFactory(activeRules));
    analysisProcessor = new AnalysisProcessor(
      mock(NoSonarFilter.class),
      mock(FileLinesContextFactory.class),
      mock(CssRules.class)
    );
  }

  JsTsContext<DefaultSensorContext> createContext(Version version) {
    var settings = new MapSettings();
    var fs = new DefaultFileSystem(baseDir);
    var runtime = new SonarLintRuntimeImpl(Version.create(8, 9), version, 1L);
    sensorStorage = mock(SensorStorage.class);
    return new JsTsContext<DefaultSensorContext>(
      new DefaultSensorContext(
        mock(SonarLintInputProject.class),
        settings,
        settings.asConfig(),
        fs,
        activeRules,
        sensorStorage,
        runtime,
        mock(HostPlatform.class),
        mock(ProgressMonitor.class)
      )
    );
  }

  @Test
  void test() {
    var context = createContext(Version.create(6, 3));

    var response = ProjectAnalysisFileResult.newBuilder()
      .addIssues(issueWithQuickFix())
      .setMetrics(Metrics.getDefaultInstance())
      .build();

    var issueCaptor = ArgumentCaptor.forClass(DefaultSonarLintIssue.class);
    doNothing().when(sensorStorage).store(issueCaptor.capture());
    analysisProcessor.processResponse(context, checks, inputFile, response);

    var sonarLintIssue = issueCaptor.getValue();

    assertThat(sonarLintIssue.quickFixes()).hasSize(1);
    var qf = sonarLintIssue.quickFixes().get(0);
    assertThat(qf.message()).isEqualTo("QuickFix message");
    var textEdit = qf.inputFileEdits().get(0).textEdits().get(0);
    assertThat(textEdit.range())
      .extracting(
        r -> r.start().line(),
        r -> r.start().lineOffset(),
        r -> r.end().line(),
        r -> r.end().lineOffset()
      )
      .containsExactly(1, 2, 3, 4);
  }

  static Issue issueWithQuickFix() {
    return issueWithQuickFix(
      IssueLocation.newBuilder()
        .setLine(1)
        .setColumn(2)
        .setEndLine(3)
        .setEndColumn(4)
        .setMessage("")
        .build()
    );
  }

  static Issue issueWithQuickFix(IssueLocation location) {
    var quickFixEdit = QuickFixEdit.newBuilder().setText(";").setLoc(location).build();
    var quickFix = QuickFix.newBuilder()
      .setMessage("QuickFix message")
      .addEdits(quickFixEdit)
      .build();
    return Issue.newBuilder()
      .setLine(1)
      .setColumn(1)
      .setEndLine(1)
      .setEndColumn(1)
      .setMessage("")
      .setRuleId("S1116")
      .setLanguage(AnalysisLanguage.ANALYSIS_LANGUAGE_JS)
      .setCost(1.0)
      .addQuickFixes(quickFix)
      .addRuleEslintKeys("foo")
      .setFilePath("index.js")
      .build();
  }

  @Test
  void test_incomplete_quick_fix_location() {
    var context = createContext(Version.create(6, 3));
    var response = ProjectAnalysisFileResult.newBuilder()
      .addIssues(issueWithQuickFix(IssueLocation.getDefaultInstance()))
      .setMetrics(Metrics.getDefaultInstance())
      .build();

    var issueCaptor = ArgumentCaptor.forClass(DefaultSonarLintIssue.class);
    doNothing().when(sensorStorage).store(issueCaptor.capture());
    analysisProcessor.processResponse(context, checks, inputFile, response);

    assertThat(issueCaptor.getValue().quickFixes()).isEmpty();
  }

  @Test
  void test_old_version() {
    var context = createContext(Version.create(6, 2));
    var response = ProjectAnalysisFileResult.newBuilder()
      .addIssues(issueWithQuickFix())
      .setMetrics(Metrics.getDefaultInstance())
      .build();

    var issueCaptor = ArgumentCaptor.forClass(DefaultSonarLintIssue.class);
    doNothing().when(sensorStorage).store(issueCaptor.capture());
    analysisProcessor.processResponse(context, checks, inputFile, response);

    assertThat(issueCaptor.getValue().quickFixes()).isEmpty();
  }

  @Test
  void test_null() {
    var context = createContext(Version.create(6, 3));
    var issue = Issue.newBuilder()
      .setLine(1)
      .setColumn(1)
      .setEndLine(1)
      .setEndColumn(1)
      .setMessage("")
      .setRuleId("S1116")
      .setLanguage(AnalysisLanguage.ANALYSIS_LANGUAGE_JS)
      .setCost(1.0)
      .addRuleEslintKeys("foo")
      .setFilePath("index.js")
      .build();
    var response = ProjectAnalysisFileResult.newBuilder()
      .addIssues(issue)
      .setMetrics(Metrics.getDefaultInstance())
      .build();

    var issueCaptor = ArgumentCaptor.forClass(DefaultSonarLintIssue.class);
    doNothing().when(sensorStorage).store(issueCaptor.capture());
    analysisProcessor.processResponse(context, checks, inputFile, response);

    assertThat(issueCaptor.getValue().quickFixes()).isEmpty();
  }
}
