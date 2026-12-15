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
package org.sonar.plugins.javascript.external;

import static org.assertj.core.api.Assertions.assertThat;
import static org.sonar.plugins.javascript.TestUtils.createInputFile;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collection;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.event.Level;
import org.sonar.scanner.plugin.api.impl.fs.DefaultInputFile;
import org.sonar.scanner.plugin.api.impl.fs.DefaultTextPointer;
import org.sonar.scanner.plugin.api.impl.fs.DefaultTextRange;
import org.sonar.api.batch.sensor.SensorContext;
import com.sonarsource.scanner.engine.sensor.test.fixtures.SensorContextTester;
import org.sonar.api.batch.sensor.issue.ExternalIssue;
import org.sonar.api.rules.RuleType;
import org.sonar.api.testfixtures.log.LogTesterJUnit5;
import org.sonar.plugins.javascript.JavaScriptPlugin;
import org.sonar.plugins.javascript.analysis.JsTsContext;

class EslintReportImporterTest {

  @TempDir
  Path tempDir;

  @RegisterExtension
  public final LogTesterJUnit5 logTester = new LogTesterJUnit5();

  private static final File BASE_DIR = new File(
    "src/test/resources/externalIssues/"
  ).getAbsoluteFile();
  private static final String CONTENT =
    "function addOne(i) {\n" +
    "    if (i != NaN) {\n" +
    "        return i ++\n" +
    "    } else {\n" +
    "      return\n" +
    "    }\n" +
    "};";

  private final SensorContextTester context = SensorContextTester.create(BASE_DIR);

  private final EslintReportImporter eslintReportImporter = new EslintReportImporter();
  private final DefaultInputFile jsInputFile = createInputFile(context, CONTENT, "file.js");
  private final DefaultInputFile tsInputFile = createInputFile(context, CONTENT, "file-ts.ts");
  private final DefaultInputFile parseErrorInputFile = createInputFile(
    context,
    CONTENT,
    "parseError.js"
  );

  @Test
  void should_create_issues_from_report() {
    logTester.setLevel(Level.DEBUG);
    setEslintReport("eslint-report.json");
    var issues = eslintReportImporter.execute(new JsTsContext<SensorContext>(context));
    assertThat(issues).hasSize(2);

    var firstIssues = issues.get(jsInputFile.absolutePath());
    assertThat(firstIssues).hasSize(3);
    var first = firstIssues.get(0);
    var second = firstIssues.get(1);
    var third = firstIssues.get(2);

    var tsIssues = issues.get(tsInputFile.absolutePath());
    assertThat(tsIssues).hasSize(1);
    var fourth = tsIssues.get(0);

    assertThat(first.type()).isEqualTo(RuleType.BUG);
    assertThat(second.type()).isEqualTo(RuleType.CODE_SMELL);

    assertThat(first.message()).isEqualTo("Use the isNaN function to compare with NaN.");
    assertThat(first.location().start().line()).isEqualTo(2);
    assertThat(first.file()).isEqualTo(jsInputFile);
    assertThat(jsInputFile.language()).isEqualTo("js");

    assertThat(third.location()).isEqualTo(
      new DefaultTextRange(new DefaultTextPointer(2, 0), new DefaultTextPointer(2, 19))
    );

    assertThat(fourth.file()).isEqualTo(tsInputFile);
    assertThat(tsInputFile.language()).isEqualTo("ts");

    assertThat(logTester.logs(Level.WARN)).contains(
      "No input file found for notExist.js. No ESLint issues will be imported on this file."
    );
    assertThat(logTester.logs(Level.WARN)).contains(
      "Parse error issue from ESLint will not be imported, file " + parseErrorInputFile.uri()
    );
  }

  @Test
  void should_skip_empty_and_null_reports_and_import_the_next_report() throws Exception {
    Path emptyReport = Files.createFile(tempDir.resolve("empty.json"));
    Path nullReport = Files.writeString(tempDir.resolve("null.json"), "null");
    Path emptyArray = Files.writeString(tempDir.resolve("empty-array.json"), "[]");
    setEslintReport(emptyReport + "," + nullReport + "," + emptyArray + ",eslint-report.json");

    var issues = eslintReportImporter.execute(new JsTsContext<SensorContext>(context));

    assertThat(issues).containsOnlyKeys(jsInputFile.absolutePath(), tsInputFile.absolutePath());
    assertThat(logTester.logs(Level.WARN))
      .contains(
        "Skipping empty or null ESLint report " + emptyReport,
        "Skipping empty or null ESLint report " + nullReport
      )
      .noneMatch(message -> message.contains(emptyArray.toString()));
  }

  @Test
  void should_log_invalid_report() {
    setEslintReport("invalid-eslint-report.json");
    eslintReportImporter.execute(new JsTsContext<SensorContext>(context));

    Collection<ExternalIssue> externalIssues = context.allExternalIssues();
    assertThat(externalIssues).isEmpty();

    assertThat(logTester.logs(Level.WARN)).contains(
      "No issues information will be saved as the report file can't be read."
    );
  }

  @Test
  void should_log_not_existing_report() {
    setEslintReport("not-existing-eslint-report.json");
    eslintReportImporter.execute(new JsTsContext<SensorContext>(context));

    Collection<ExternalIssue> externalIssues = context.allExternalIssues();
    assertThat(externalIssues).isEmpty();

    assertThat(logTester.logs(Level.WARN)).contains(
      "No issues information will be saved as the report file can't be read."
    );
  }

  @Test
  void should_resolve_module_relative_paths_when_importing_from_project_context() throws Exception {
    Path moduleDir = Files.createDirectories(tempDir.resolve("module"));
    Path report = moduleDir.resolve("report.json");
    Files.writeString(
      report,
      """
      [
        {
          "filePath": "src/file.ts",
          "messages": [
            {
              "ruleId": "semi",
              "message": "External issue",
              "line": 1,
              "column": 1,
              "endLine": 1,
              "endColumn": 2
            }
          ]
        }
      ]
      """
    );

    var projectContext = SensorContextTester.create(tempDir.toFile());
    var inputFile = createInputFile(projectContext, CONTENT, "module/src/file.ts", "ts");

    var issues = eslintReportImporter.execute(
      new JsTsContext<SensorContext>(projectContext),
      List.of(new EslintReportImporter.PreparedReport(report.toFile(), moduleDir.toFile()))
    );

    assertThat(issues).containsOnlyKeys(inputFile.absolutePath());
    assertThat(issues.get(inputFile.absolutePath())).hasSize(1);
    assertThat(issues.get(inputFile.absolutePath()).get(0).file()).isEqualTo(inputFile);
  }

  private void setEslintReport(String reportFileName) {
    context.settings().setProperty(JavaScriptPlugin.ESLINT_REPORT_PATHS, reportFileName);
  }
}
