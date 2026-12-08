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
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { testProject } from '../../packages/ruling/testProject.js';
import { close, metadata, getTiming } from 'typescript/lifecycle';
import { ProgramSelectionArchive } from '../../packages/analysis/src/program-selection/archive.js';
import { normalizeToAbsolutePath } from '../../packages/shared/src/helpers/files.js';
const [project, baseDir, output] = process.argv.slice(2);
const programSelectionArchive = output.replace(/\.json$/, '.program-selection.gz');
try {
  let payload;
  await testProject(project, {
    baseDir,
    programSelectionArchive,
    onAnalysis(results, analysisMs) {
      const analysisEndedAt = performance.timeOrigin + performance.now();
      const absoluteFiles = Object.keys(results.files).map(normalizeToAbsolutePath);
      const files = Object.entries(results.files).map(([file, result]) => ({
        file: path.relative(baseDir, file),
        ...('error' in result
          ? { error: result.error }
          : {
              issues: result.issues,
              parsingErrors: result.parsingErrors ?? [],
            }),
      }));
      payload = {
        backend: process.env.SONARJS_TYPESCRIPT_BACKEND,
        compilerVersion: metadata.compilerVersion,
        project,
        baseDir,
        analysisMs,
        analysisEndedAt,
        ipc: getTiming(),
        absoluteFiles,
        files,
        warnings: results.meta.warnings,
        peakRssBytes: process.resourceUsage().maxRSS * 1024,
      };
    },
  });
  if (!payload) throw new Error(`No analysis output for ${project}`);
  const { absoluteFiles, ...result } = payload;
  const selection = new ProgramSelectionArchive(
    programSelectionArchive,
    normalizeToAbsolutePath(baseDir),
    'replay',
  );
  const programs = selection
    .getRestoredSelections(absoluteFiles)
    .map(({ program, requestedFiles }) => ({
      ...program,
      files: requestedFiles.map(file => path.relative(baseDir, file)).sort(),
    }));
  const noProgram = absoluteFiles
    .filter(file => selection.hasNoProgram(file))
    .map(file => path.relative(baseDir, file))
    .sort();
  await writeFile(output, JSON.stringify({ ...result, programs, noProgram }, null, 2));
} finally {
  close();
}
