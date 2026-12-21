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

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.RETURNS_SELF;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.sonarsource.scanner.engine.sensor.test.fixtures.TestInputFileBuilder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.sonar.api.batch.fs.InputFile;
import org.sonar.api.batch.sensor.issue.NewIssue;
import org.sonar.api.batch.sensor.issue.fix.NewInputFileEdit;
import org.sonar.api.batch.sensor.issue.fix.NewQuickFix;
import org.sonar.api.batch.sensor.issue.fix.NewTextEdit;
import org.sonar.plugins.javascript.analyzeproject.grpc.Issue;
import org.sonar.plugins.javascript.analyzeproject.grpc.IssueLocation;
import org.sonar.plugins.javascript.analyzeproject.grpc.QuickFix;
import org.sonar.plugins.javascript.analyzeproject.grpc.QuickFixEdit;

class QuickFixSupportTest {

  private final InputFile file = TestInputFileBuilder.create("module", "file.js")
    .setContents("first\nsecond\nthird")
    .build();
  private final NewIssue issue = mock(NewIssue.class);
  private final NewQuickFix fix = mock(NewQuickFix.class, RETURNS_SELF);
  private final NewInputFileEdit fileEdit = mock(NewInputFileEdit.class, RETURNS_SELF);

  @BeforeEach
  void setUp() {
    when(issue.newQuickFix()).thenReturn(fix);
    when(fix.newInputFileEdit()).thenReturn(fileEdit);
  }

  @Test
  void addsQuickFixWithMessageAndTextEdit() {
    var textEdit = mock(NewTextEdit.class, RETURNS_SELF);
    when(fileEdit.newTextEdit()).thenReturn(textEdit);
    var location = IssueLocation.newBuilder()
      .setLine(1)
      .setColumn(2)
      .setEndLine(3)
      .setEndColumn(4)
      .build();

    QuickFixSupport.addQuickFixes(issueWithQuickFix(location), issue, file);

    verify(textEdit).at(file.newRange(1, 2, 3, 4));
    verify(textEdit).withNewText(";");
    verify(fileEdit).on(file);
    verify(fileEdit).addTextEdit(textEdit);
    verify(fix).addInputFileEdit(fileEdit);
    verify(fix).message("QuickFix message");
    verify(issue).addQuickFix(fix);
  }

  @Test
  void skipsQuickFixWithIncompleteLocation() {
    QuickFixSupport.addQuickFixes(
      issueWithQuickFix(IssueLocation.getDefaultInstance()),
      issue,
      file
    );

    verify(issue, never()).addQuickFix(any());
  }

  @Test
  void ignoresIssueWithoutQuickFixes() {
    QuickFixSupport.addQuickFixes(Issue.getDefaultInstance(), issue, file);

    verifyNoInteractions(issue);
  }

  private static Issue issueWithQuickFix(IssueLocation location) {
    var edit = QuickFixEdit.newBuilder().setText(";").setLoc(location);
    var quickFix = QuickFix.newBuilder().setMessage("QuickFix message").addEdits(edit);
    return Issue.newBuilder().addQuickFixes(quickFix).build();
  }
}
