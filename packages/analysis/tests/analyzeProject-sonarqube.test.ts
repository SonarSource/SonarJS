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
import assert from 'node:assert';
import { describe, it, beforeEach, type Mock, mock } from 'node:test';
import { expect } from 'expect';
import { join } from 'node:path/posix';
import { normalizePath, normalizeToAbsolutePath } from '../../shared/src/helpers/files.js';
import { analyzeProject, cancelAnalysis } from '../src/analyzeProject.js';
import {
  initFileStoresForAnalysis,
  sourceFileStore,
  tsConfigStore,
} from '../src/file-stores/index.js';
import { ErrorCode } from '../src/contracts/error.js';
import ts from 'typescript';
import { valid } from 'semver';
import type { RuleConfig } from '../src/jsts/linter/config/rule-config.js';
import type { RuleConfig as CssRuleConfig } from '../src/css/linter/config.js';
import { getProgramCacheManager } from '../src/jsts/program/cache/programCache.js';
import { getSourceFileContentCache } from '../src/jsts/program/cache/sourceFileCache.js';
import { Linter } from '../src/jsts/linter/linter.js';
import { getCurrentFileModuleReferences } from '../src/jsts/rules/helpers/module.js';
import {
  getCachedProgramOptions,
  clearProgramOptionsCache,
} from '../src/jsts/program/cache/programOptionsCache.js';
import { sanitizeInputFiles, type ProjectAnalysisFileInput } from '../src/common/input-sanitize.js';
import {
  createConfigurationFromInput,
  type ConfigurationInput,
} from '../src/common/configuration.js';
import { DEFAULT_SUPPRESSED_ISSUE_RESOLUTION_COMMENT } from '../src/jsts/linter/issues/transform.js';
import { deserializeProtobuf } from '../src/jsts/parsers/ast.js';
import { ProgramSelectionArchive } from '../src/program-selection/archive.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function initForTest(
  configOptions: ConfigurationInput,
  inputFiles?: Record<string, ProjectAnalysisFileInput>,
) {
  const configuration = createConfigurationFromInput(configOptions);
  const sanitizedFiles = inputFiles
    ? await sanitizeInputFiles(inputFiles, configuration)
    : undefined;
  await initFileStoresForAnalysis(configuration, sanitizedFiles?.files);
  return configuration;
}

const fixtures = normalizePath(join(import.meta.dirname, 'fixtures-sonarqube'));
const rules: RuleConfig[] = [
  {
    key: 'S1116',
    configurations: [],
    fileTypeTargets: ['MAIN'],
    language: 'ts',
    analysisModes: ['DEFAULT'],
  },
];

describe('SonarQube project analysis', () => {
  beforeEach(() => {
    // Clear all caches before each test
    tsConfigStore.clearCache();
    sourceFileStore.clearCache();
    getProgramCacheManager().clear();
    clearProgramOptionsCache();
  });

  it('should serialize AST locations with scanner coordinates', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'line-separator.js');
    const fileContent = 'const a=1;\u2028const b=2;';
    const configuration = await initForTest(
      { baseDir, skipAst: false },
      { [filePath]: { filePath, fileContent, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules: [], bundles: [] }, configuration);
    const fileResult = result.files[normalizeToAbsolutePath(filePath)];

    assert(fileResult && !('error' in fileResult) && 'ast' in fileResult && fileResult.ast);
    const protobufAst = deserializeProtobuf(fileResult.ast);
    expect(protobufAst.program?.body?.[1]?.loc).toMatchObject({
      start: { line: 1, column: fileContent.indexOf('const b') },
      end: { line: 1, column: fileContent.length },
    });
  });

  for (const [directory, fileName] of [
    ['basic', 'main.ts'],
    ['no-tsconfig', 'orphan.ts'],
  ] as const) {
    it(`should not report missing type information when type checking is disabled (${directory})`, async context => {
      const log = context.mock.method(console, 'log', () => {});
      const baseDir = join(fixtures, directory);
      const filePath = join(baseDir, fileName);
      const configuration = await initForTest(
        { baseDir, skipAst: false, disableTypeChecking: true },
        { [filePath]: { filePath, fileContent: 'const value = 1;', fileType: 'MAIN' } },
      );

      const result = await analyzeProject({ rules: [], bundles: [] }, configuration);
      const fileResult = result.files[normalizeToAbsolutePath(filePath)];

      assert(fileResult && !('error' in fileResult) && 'ast' in fileResult && fileResult.ast);
      expect(deserializeProtobuf(fileResult.ast).program?.body).toHaveLength(1);
      const messages = log.mock.calls.map(call => String(call.arguments[0])).join('\n');
      expect(messages).not.toContain('not part of any tsconfig.json');
      expect(messages).not.toContain('JS/TS file analyzed without type-checking');
    });
  }

  it('should analyze files using tsconfig', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'main.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(filePath)];
    expect(fileResult).toBeDefined();
    // Should find an issue from S1116 (empty statement - the extra semicolon)
    expect('issues' in fileResult! && fileResult!.issues.length).toBeGreaterThan(0);

    // Verify it created a TypeScript program
    expect(
      consoleLogMock.calls.some(call =>
        /Creating TypeScript\(\d+\.\d+\.\d+\) program/.test(call.arguments[0] as string),
      ),
    ).toBe(true);
  });

  it('releases scanner parser and module-reference caches before the next request', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'main.ts');
    const configuration = await initForTest(
      { baseDir },
      {
        [filePath]: {
          filePath,
          fileContent: "import { value } from 'example'; const x: number = value;;",
          fileType: 'MAIN',
        },
      },
    );
    const collectPackageImports = Linter.collectPackageImports;
    let moduleReferences: ReadonlySet<string> | undefined;
    const collectImportsMock = mock.method(Linter, 'collectPackageImports', (sourceCode, path) => {
      moduleReferences = getCurrentFileModuleReferences(sourceCode);
      expect(moduleReferences.has('example')).toBe(true);
      return collectPackageImports.call(Linter, sourceCode, path);
    });

    try {
      await analyzeProject({ rules, bundles: [] }, configuration);
    } finally {
      collectImportsMock.mock.restore();
    }

    // The last SourceCode contains parser services that reference the whole TypeScript Program.
    // It must not remain live while the next SQAA request loads another archive and program.
    const cachedOptions = getCachedProgramOptions(join(baseDir, 'tsconfig.json'));
    expect(cachedOptions).toBeDefined();
    expect(cachedOptions).not.toHaveProperty('host');
    expect(moduleReferences?.size).toBe(0);
    expect(getSourceFileContentCache().size).toBe(0);
    expect(
      (Linter as unknown as { linter: { getSourceCode(): unknown } }).linter.getSourceCode(),
    ).toBeNull();
  });

  it('releases scanner state and cancellation scope when analysis fails', async () => {
    const baseDir = normalizeToAbsolutePath(join(fixtures, 'no-tsconfig'));
    const configuration = await initForTest({ baseDir });
    const initialize = mock.method(Linter, 'initialize', async () => {
      throw new Error('linter initialization failed');
    });
    const release = mock.method(Linter, 'releaseAfterAnalysis');
    try {
      await expect(analyzeProject({ rules, bundles: [] }, configuration)).rejects.toThrow(
        'linter initialization failed',
      );
      expect(release.mock.callCount()).toBe(1);
      expect(cancelAnalysis()).toBe(false);
    } finally {
      initialize.mock.restore();
      release.mock.restore();
    }
  });

  it('should record the first tsconfig that actually wins for a file', async () => {
    const baseDir = normalizeToAbsolutePath(
      fs.mkdtempSync(path.join(os.tmpdir(), 'program-selection-winner-')),
    );
    const filePath = normalizeToAbsolutePath('main.ts', baseDir);
    const firstTsconfig = normalizeToAbsolutePath('first.json', baseDir);
    const secondTsconfig = normalizeToAbsolutePath('second.json', baseDir);
    fs.writeFileSync(filePath, 'const x: number = 1;;');
    fs.writeFileSync(firstTsconfig, '{"compilerOptions":{"strict":false},"files":["main.ts"]}');
    fs.writeFileSync(secondTsconfig, '{"compilerOptions":{"strict":true},"files":["main.ts"]}');
    const archivePath = path.join(baseDir, 'selection.pb.gz');
    const recorder = new ProgramSelectionArchive(archivePath, baseDir);
    const configuration = await initForTest(
      { baseDir, tsConfigPaths: [firstTsconfig, secondTsconfig] },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    await analyzeProject({ rules, bundles: [], programSelection: recorder }, configuration);
    recorder.end();

    expect(
      new ProgramSelectionArchive(archivePath, baseDir).getRestoredSelections([filePath]),
    ).toEqual([
      expect.objectContaining({
        program: expect.objectContaining({
          kind: 'configured',
          tsconfig: firstTsconfig,
        }),
      }),
    ]);
  });

  it('should report a missing extended config followed by a cached valid config', async context => {
    const log = context.mock.method(console, 'log', () => {});
    const baseDir = normalizeToAbsolutePath(
      fs.mkdtempSync(path.join(os.tmpdir(), 'missing-extends-cached-config-')),
    );
    context.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(baseDir, 'base.json'), '{"compilerOptions":{"strict":true}}');
    const filePaths = ['first.ts', 'second.ts'].map(file => normalizeToAbsolutePath(file, baseDir));
    const tsconfigs = ['first.json', 'second.json'].map(file =>
      normalizeToAbsolutePath(file, baseDir),
    );
    for (const [index, filePath] of filePaths.entries()) {
      fs.writeFileSync(filePath, 'const x: number = 1;;');
      fs.writeFileSync(
        tsconfigs[index],
        JSON.stringify({
          // The first config caches base.json before the second config reads it.
          extends: index === 0 ? './base.json' : ['@missing/tsconfig', './base.json'],
          files: [path.basename(filePath)],
        }),
      );
    }
    const inputFiles = Object.fromEntries(
      filePaths.map(filePath => [filePath, { filePath, fileType: 'MAIN' as const }]),
    );
    const configuration = await initForTest({ baseDir, tsConfigPaths: tsconfigs }, inputFiles);
    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    const expectedWarning =
      'At least one referenced/extended tsconfig.json could not be resolved after trying multiple lookup paths. Analysis will continue without the missing configuration. Please install project dependencies using your package manager for a more complete analysis. Check DEBUG logs for the lookup paths tried.';
    expect(result.meta.warnings).toEqual([expectedWarning]);
    const warnings = log.mock.calls
      .map(call => call.arguments[0])
      .filter(message => message.startsWith('WARN'));
    expect(warnings).toEqual([`WARN ${tsconfigs[1]}: ${expectedWarning}`]);
    expect(Object.keys(result.files).sort()).toEqual([...filePaths].sort());
  });

  it('should report missing extended configs during replay with one summary notification', async context => {
    const log = context.mock.method(console, 'log', () => {});
    const baseDir = normalizeToAbsolutePath(
      fs.mkdtempSync(path.join(os.tmpdir(), 'program-selection-missing-extends-')),
    );
    context.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
    const filePaths = ['first.ts', 'second.ts'].map(file => normalizeToAbsolutePath(file, baseDir));
    const tsconfigs = ['first.json', 'second.json'].map(file =>
      normalizeToAbsolutePath(file, baseDir),
    );
    for (const [index, filePath] of filePaths.entries()) {
      fs.writeFileSync(filePath, 'const x: number = 1;;');
      fs.writeFileSync(
        tsconfigs[index],
        JSON.stringify({
          extends: '@monorepo/tsconfig/nextjs.json',
          files: [path.basename(filePath)],
        }),
      );
    }
    const inputFiles = Object.fromEntries(
      filePaths.map(filePath => [filePath, { filePath, fileType: 'MAIN' as const }]),
    );
    const archivePath = path.join(baseDir, 'selection.pb.gz');
    const recorder = new ProgramSelectionArchive(archivePath, baseDir, 'record');
    const configuration = await initForTest({ baseDir, tsConfigPaths: tsconfigs }, inputFiles);
    const recorded = await analyzeProject(
      { rules, bundles: [], programSelection: recorder },
      configuration,
    );
    recorder.end();

    const replay = new ProgramSelectionArchive(archivePath, baseDir, 'replay');
    expect(replay.getRestoredSelections(filePaths).map(selection => selection.program)).toEqual(
      tsconfigs.map(tsconfig => expect.objectContaining({ kind: 'configured', tsconfig })),
    );
    const replayConfiguration = await initForTest({ baseDir }, inputFiles);
    const firstReplayCall = log.mock.calls.length;
    const restored = await analyzeProject(
      { rules, bundles: [], programSelection: replay },
      replayConfiguration,
    );

    const expectedWarning =
      'At least one referenced/extended tsconfig.json could not be resolved after trying multiple lookup paths. Analysis will continue without the missing configuration. Please install project dependencies using your package manager for a more complete analysis. Check DEBUG logs for the lookup paths tried.';
    expect(recorded.meta.warnings).toEqual([expectedWarning]);
    expect(restored.meta.warnings).toEqual([expectedWarning]);
    const warnings = log.mock.calls
      .slice(firstReplayCall)
      .map(call => call.arguments[0])
      .filter(message => message.startsWith('WARN'));
    expect(warnings).toEqual(tsconfigs.map(tsconfig => `WARN ${tsconfig}: ${expectedWarning}`));
    expect(restored.files).toEqual(recorded.files);
  });

  it('should replay Vue files from orphan entry-point groups', async () => {
    const baseDir = normalizeToAbsolutePath(join(fixtures, 'program-selection-vue'));
    const filePath = normalizeToAbsolutePath(join(baseDir, 'prop-mutation.vue'));
    const archivePath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'program-selection-vue-')),
      'selection.pb.gz',
    );
    const vueRules: RuleConfig[] = [
      {
        key: 'S8951',
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'js',
        analysisModes: ['DEFAULT'],
      },
    ];
    const recorder = new ProgramSelectionArchive(archivePath, baseDir);
    const recordingConfiguration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );
    const recorded = await analyzeProject(
      { rules: vueRules, bundles: [], programSelection: recorder },
      recordingConfiguration,
    );
    recorder.end();
    const recordedFile = recorded.files[filePath];
    expect(recordedFile && 'issues' in recordedFile ? recordedFile.issues : undefined).toEqual([
      expect.objectContaining({ ruleId: 'S8951' }),
    ]);

    const replay = new ProgramSelectionArchive(archivePath, baseDir);
    expect(replay.getRestoredSelections([filePath])).toEqual([
      expect.objectContaining({ program: expect.objectContaining({ kind: 'orphan' }) }),
    ]);
    const replayConfiguration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );
    const restored = await analyzeProject(
      { rules: vueRules, bundles: [], programSelection: replay },
      replayConfiguration,
    );
    const restoredFile = restored.files[filePath];
    expect(restoredFile && 'issues' in restoredFile ? restoredFile.issues : undefined).toEqual([
      expect.objectContaining({ ruleId: 'S8951' }),
    ]);
    expect(restored.meta.telemetry?.programCreation.succeeded).toBe(1);
  });

  it('should honor an explicitly recorded no-program outcome', async () => {
    const baseDir = normalizeToAbsolutePath(join(fixtures, 'no-tsconfig'));
    const filePath = normalizeToAbsolutePath(join(baseDir, 'orphan.ts'));
    const archivePath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'program-selection-empty-')),
      'selection.pb.gz',
    );
    const recorder = new ProgramSelectionArchive(archivePath, baseDir);
    const recordingConfiguration = await initForTest(
      { baseDir, createTSProgramForOrphanFiles: false },
      { [filePath]: { filePath, fileType: 'MAIN', fileContent: '[80, 3, 9].sort();' } },
    );
    await analyzeProject(
      { rules, bundles: [], programSelection: recorder },
      recordingConfiguration,
    );
    recorder.end();
    const replay = new ProgramSelectionArchive(archivePath, baseDir);
    expect(replay.hasNoProgram(filePath)).toBe(true);
    const sortRule: RuleConfig[] = [
      {
        key: 'S2871',
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'ts',
        analysisModes: ['DEFAULT'],
      },
    ];
    const configuration = await initForTest(
      { baseDir, createTSProgramForOrphanFiles: false },
      { [filePath]: { filePath, fileType: 'MAIN', fileContent: '[80, 3, 9].sort();' } },
    );

    const result = await analyzeProject(
      { rules: sortRule, bundles: [], programSelection: replay },
      configuration,
    );

    const fileResult = result.files[filePath];
    expect(fileResult && 'issues' in fileResult ? fileResult.issues : undefined).toEqual([]);
    expect(result.meta.telemetry?.programCreation.succeeded).toBe(0);
  });

  it('rejects a context-backed file with no recorded program outcome', async () => {
    const baseDir = normalizeToAbsolutePath(join(fixtures, 'no-tsconfig'));
    const filePath = normalizeToAbsolutePath(join(baseDir, 'orphan.ts'));
    const archivePath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'program-selection-missing-')),
      'selection.pb.gz',
    );
    new ProgramSelectionArchive(archivePath, baseDir, 'record').end();
    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN', fileContent: 'const value = 1;' } },
    );
    await expect(
      analyzeProject(
        {
          rules,
          bundles: [],
          programSelection: new ProgramSelectionArchive(archivePath, baseDir, 'replay'),
        },
        configuration,
      ),
    ).rejects.toThrow('No recorded TypeScript program outcome');
  });

  it('should apply the test-file heuristic only to rule selection', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'heuristic.test.js');
    const heuristicRules: RuleConfig[] = [
      {
        key: 'S1116',
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'js',
        analysisModes: ['DEFAULT'],
      },
      {
        key: 'S3504',
        configurations: [],
        fileTypeTargets: ['TEST'],
        language: 'js',
        analysisModes: ['DEFAULT'],
      },
    ];
    const configuration = await initForTest(
      { baseDir, disableTypeChecking: true },
      {
        [filePath]: {
          filePath,
          fileType: 'MAIN',
          fileContent: 'var foo = 42;;',
        },
      },
    );

    const result = await analyzeProject({ rules: heuristicRules, bundles: [] }, configuration);
    const fileResult = result.files[normalizeToAbsolutePath(filePath)];

    expect(fileResult).toBeDefined();
    expect(fileResult && 'issues' in fileResult).toBe(true);
    if (fileResult && 'issues' in fileResult) {
      expect(fileResult.issues).toEqual([expect.objectContaining({ ruleId: 'S3504' })]);
      expect(fileResult.metrics).toEqual(
        expect.objectContaining({
          ncloc: [1],
          statements: expect.any(Number),
        }),
      );
    }
  });

  it('should select rules by central test classification with a partial sonar.tests', async () => {
    const baseDir = join(fixtures, 'basic');
    const classificationRules: RuleConfig[] = [
      ...['S2068', 'S6418', 'S9382'].map(key => ({ key, fileTypeTargets: ['MAIN' as const] })),
      ...['S2187', 'S2925'].map(key => ({ key, fileTypeTargets: ['TEST' as const] })),
    ].map(({ key, fileTypeTargets }) => ({
      key,
      configurations: [],
      fileTypeTargets,
      language: 'js',
      analysisModes: ['DEFAULT'],
    }));
    const fileContent = `
      const dbPassword = 'xK9#mP2$vL5nQ8wR';
      const secret = 'aB3dE6fH9jK2mN5pQ8sT1vW4yZ7cX0gLuRoIeYtq';
      async function run(items) {
        for (const item of items) {
          await item();
        }
      }
      cy.wait(1000);
    `;
    const files = {
      testCase: join(baseDir, 'src/component.test.js'),
      testHelper: join(baseDir, 'src/__tests__/helpers.js'),
      explicitTest: join(baseDir, 'tests/login.js'),
      production: join(baseDir, 'src/component.js'),
    };
    const configuration = await initForTest(
      { baseDir, tests: ['tests'], disableTypeChecking: true },
      Object.fromEntries(
        Object.values(files).map(filePath => [
          filePath,
          { filePath, fileType: 'MAIN' as const, fileContent },
        ]),
      ),
    );

    const result = await analyzeProject({ rules: classificationRules, bundles: [] }, configuration);
    const ruleIds = (filePath: string) => {
      const fileResult = result.files[normalizeToAbsolutePath(filePath)];
      assert(fileResult && 'issues' in fileResult);
      return [...new Set(fileResult.issues.map(issue => issue.ruleId))].sort();
    };

    expect(ruleIds(files.testCase)).toEqual(['S2187', 'S2925']);
    expect(ruleIds(files.testHelper)).toEqual(['S2925']);
    expect(ruleIds(files.explicitTest)).toEqual(['S2925']);
    expect(ruleIds(files.production)).toEqual(['S2068', 'S6418', 'S9382']);
  });

  it('should analyze files from referenced tsconfigs', async () => {
    const baseDir = join(fixtures, 'referenced');
    const mainFile = join(baseDir, 'main.ts');
    const helperFile = join(baseDir, 'libs/helper.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir },
      {
        [mainFile]: { filePath: mainFile, fileType: 'MAIN' },
        [helperFile]: { filePath: helperFile, fileType: 'MAIN' },
      },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Both files should be analyzed
    expect(result.files[normalizeToAbsolutePath(mainFile)]).toBeDefined();
    expect(result.files[normalizeToAbsolutePath(helperFile)]).toBeDefined();

    // Should have processed both tsconfigs
    const tsconfigLogs = consoleLogMock.calls.filter(call =>
      (call.arguments[0] as string)?.includes('Creating TypeScript'),
    );
    expect(tsconfigLogs.length).toBeGreaterThanOrEqual(1);
  });

  it('should handle tsconfig references with backslashes', async () => {
    const baseDir = join(fixtures, 'backslash-reference');
    const rootFile = join(baseDir, 'file.ts');
    const subFile = join(baseDir, 'subdir/file.ts');

    // Don't pass explicit files - let the system discover them from tsconfigs
    const configuration = await initForTest({ baseDir });
    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Both files should be analyzed despite backslash in tsconfig reference
    expect(Object.keys(result.files)).toEqual(expect.arrayContaining([rootFile, subFile]));
  });

  it('should skip nonexistent tsconfig references with warning', async ({ mock }) => {
    mock.method(console, 'log');
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const baseDir = join(fixtures, 'nonexistent-reference');
    const filePath = join(baseDir, 'file.ts');

    const configuration = await initForTest({ baseDir });
    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // File should still be analyzed despite invalid reference
    expect(Object.keys(result.files)).toContain(filePath);

    // Should log warning about skipping missing reference
    const warningLogs = consoleLogMock.calls.filter(call =>
      (call.arguments[0] as string)?.includes('Skipping missing referenced tsconfig.json'),
    );
    expect(warningLogs.length).toBeGreaterThanOrEqual(1);
  });

  it('yields to the event loop between TypeScript programs', async () => {
    const baseDir = join(fixtures, 'multiple-tsconfigs');
    const frontend = join(baseDir, 'frontend/app.ts');
    const backend = join(baseDir, 'backend/server.ts');
    const configuration = await initForTest(
      { baseDir },
      {
        [frontend]: { filePath: frontend, fileType: 'MAIN' },
        [backend]: { filePath: backend, fileType: 'MAIN' },
      },
    );
    const events: string[] = [];
    await analyzeProject({ rules, bundles: [] }, configuration, message => {
      if (message.messageType === 'fileResult') {
        events.push('file');
        if (events.length === 1) {
          setImmediate(() => events.push('yield'));
        }
      }
    });
    expect(events).toEqual(['file', 'yield', 'file']);
  });

  it('should analyze files from multiple independent tsconfigs', async () => {
    const baseDir = join(fixtures, 'multiple-tsconfigs');
    const frontendFile = join(baseDir, 'frontend/app.ts');
    const backendFile = join(baseDir, 'backend/server.ts');

    const configuration = await initForTest(
      { baseDir },
      {
        [frontendFile]: { filePath: frontendFile, fileType: 'MAIN' },
        [backendFile]: { filePath: backendFile, fileType: 'MAIN' },
      },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Both files should be analyzed
    const frontendResult = result.files[normalizeToAbsolutePath(frontendFile)];
    const backendResult = result.files[normalizeToAbsolutePath(backendFile)];
    expect(frontendResult).toBeDefined();
    expect(backendResult).toBeDefined();

    // Both files should have issues (empty statements)
    expect('issues' in frontendResult! && frontendResult!.issues.length).toBeGreaterThan(0);
    expect('issues' in backendResult! && backendResult!.issues.length).toBeGreaterThan(0);

    expect(result.meta.telemetry).toBeDefined();
    expect(result.meta.telemetry?.typescriptVersions.length).toBeGreaterThan(0);
    for (const version of result.meta.telemetry!.typescriptVersions) {
      expect(valid(version)).toBeTruthy();
    }
    expect(result.meta.telemetry).toMatchObject({
      typescriptNativePreview: true,
      ecmaScriptVersions: ['ES2020', 'ES2022'],
      esmFileCount: 0,
      cjsFileCount: 2,
      programCreation: {
        attempted: 2,
        succeeded: 2,
        failed: 0,
      },
    });
    expect(result.meta.telemetry?.compilerOptions.module).toEqual(['commonjs', 'nodenext']);
    expect(result.meta.telemetry?.compilerOptions.lib).toEqual(['dom', 'es2020', 'es2022']);
  });

  it('should analyze files not in any tsconfig with default options', async () => {
    const baseDir = join(fixtures, 'no-tsconfig');
    const filePath = join(baseDir, 'orphan.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    expect(result.files[normalizeToAbsolutePath(filePath)]).toBeDefined();

    // Should log that files are analyzed using default options (no tsconfig found)
    expect(
      consoleLogMock.calls.some(call =>
        (call.arguments[0] as string)?.includes('using default options'),
      ),
    ).toBe(true);
  });

  it('should not populate program cache in SonarQube mode', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'main.ts');

    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    await analyzeProject({ rules, bundles: [] }, configuration);

    // SonarQube uses createStandardProgram which doesn't use the cache manager
    // (unlike SonarLint which uses createOrGetCachedProgramForFile)
    // Verify cache is empty after analysis
    const cacheManager = getProgramCacheManager();
    const stats = cacheManager.getCacheStats();
    expect(stats.size).toBe(0);
  });

  it('should not use watch program in SonarQube mode', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'main.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    // sonarlint is not set, so it's SonarQube mode
    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    await analyzeProject({ rules, bundles: [] }, configuration);

    // Should NOT use incremental/watch program logs
    expect(
      consoleLogMock.calls.some(call => (call.arguments[0] as string)?.includes('Cache HIT')),
    ).toBe(false);
    expect(
      consoleLogMock.calls.some(call => (call.arguments[0] as string)?.includes('Cache MISS')),
    ).toBe(false);
  });

  it('should analyze without touching filesystem when canAccessFileSystem is false', async () => {
    const baseDir = '/path/does/not/exist';
    const filePath = join(normalizePath(baseDir), 'file.ts');

    const configuration = await initForTest(
      { baseDir, canAccessFileSystem: false },
      { [filePath]: { filePath, fileType: 'MAIN', fileContent: 'const x: number = 1;;' } },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // File should be analyzed (result entry exists)
    expect(result.files[normalizeToAbsolutePath(filePath)]).toBeDefined();
  });

  it('should return empty result for empty project', async () => {
    const baseDir = join(fixtures, 'basic');

    // Use canAccessFileSystem: false with no files to simulate an empty project
    const configuration = await initForTest({ baseDir, canAccessFileSystem: false });

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    expect(result).toEqual({
      files: {},
      meta: {
        warnings: [],
        telemetry: {
          typescriptVersions: ['not-detected'],
          typescriptNativePreview: false,
          compilerOptions: {},
          ecmaScriptVersions: ['not-detected'],
          esmFileCount: 0,
          cjsFileCount: 0,
          denoImportCounts: {},
          packageImportFileCounts: {},
          generatedSources: {
            familyCount: 0,
            resolvedFileCount: 0,
            taggedFileCount: 0,
            families: [],
          },
          programCreation: {
            attempted: 0,
            succeeded: 0,
            failed: 0,
          },
        },
      },
    });
  });

  it('should cancel analysis', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'main.ts');

    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const analysisPromise = analyzeProject({ rules, bundles: [] }, configuration, message => {
      expect(message).toEqual({ messageType: 'cancelled' });
    });
    cancelAnalysis();
    await analysisPromise;
  });

  it('does not record a no-program outcome for an orphan group cancelled partway through', async () => {
    const baseDir = normalizeToAbsolutePath(
      fs.mkdtempSync(path.join(os.tmpdir(), 'program-selection-cancel-')),
    );
    const firstFile = normalizeToAbsolutePath(join(baseDir, 'first.ts'));
    const secondFile = normalizeToAbsolutePath(join(baseDir, 'second.ts'));
    fs.writeFileSync(firstFile, 'const first = 1;;');
    fs.writeFileSync(secondFile, 'const second = 2;;');
    const configuration = await initForTest(
      { baseDir },
      {
        [firstFile]: { filePath: firstFile, fileType: 'MAIN' },
        [secondFile]: { filePath: secondFile, fileType: 'MAIN' },
      },
    );
    const archivePath = path.join(baseDir, 'analysis-metadata.pb.gz');
    const programSelection = new ProgramSelectionArchive(archivePath, baseDir, 'record');
    const messages: string[] = [];

    await analyzeProject({ rules, bundles: [], programSelection }, configuration, message => {
      messages.push(message.messageType);
      if (message.messageType === 'fileResult') {
        cancelAnalysis();
      }
    });
    programSelection.end();

    expect(messages).toEqual(['fileResult', 'cancelled']);
    expect(fs.statSync(archivePath).size).toBeGreaterThan(0);
  });

  it('should handle invalid tsconfig gracefully', async () => {
    const baseDir = join(fixtures, 'invalid-tsconfig');

    const configuration = await initForTest({ baseDir });
    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    expect(result.meta.warnings.length).toEqual(1);
    const resultWarning = result.meta.warnings.at(0);
    expect(resultWarning).toEqual(
      `Failed to parse TSConfig file ${join(baseDir, 'tsconfig.json')}. Highest TypeScript supported version is ${ts.version}`,
    );
  });

  it('should log one warning and retain the analysis notification when extended tsconfig is missing', async ({
    mock,
  }) => {
    const log = mock.method(console, 'log', () => {});
    const baseDir = join(fixtures, 'missing-extends');

    const configuration = await initForTest({ baseDir });
    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    expect(result.meta.warnings.length).toEqual(1);
    const resultWarning = result.meta.warnings.at(0);
    expect(resultWarning).toEqual(
      'At least one referenced/extended tsconfig.json could not be resolved after trying multiple lookup paths. Analysis will continue without the missing configuration. Please install project dependencies using your package manager for a more complete analysis. Check DEBUG logs for the lookup paths tried.',
    );
    const warnings = log.mock.calls
      .map(call => call.arguments[0])
      .filter(message => message.startsWith('WARN'));
    expect(warnings).toEqual([`WARN ${join(baseDir, 'tsconfig.json')}: ${resultWarning}`]);
  });

  it('should stream results via incrementalResults callback', async () => {
    const baseDir = join(fixtures, 'basic');
    const filePath = join(baseDir, 'main.ts');

    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const receivedMessages: unknown[] = [];
    await analyzeProject({ rules, bundles: [] }, configuration, message => {
      receivedMessages.push(message);
    });

    // Should receive incremental results for the file (messageType: 'fileResult')
    expect(receivedMessages.length).toBeGreaterThan(0);
    expect(
      receivedMessages.some(m => (m as { messageType: string }).messageType === 'fileResult'),
    ).toBe(true);

    // When using incrementalResultsChannel, results go to callback not to final result
    // Verify file result was sent via channel
    const fileResult = receivedMessages.find(
      m => (m as { messageType: string; filename?: string }).filename === filePath,
    );
    expect(fileResult).toBeDefined();

    const metaResult = receivedMessages.find(
      m => (m as { messageType: string }).messageType === 'meta',
    ) as { messageType: string; telemetry?: unknown } | undefined;
    expect(metaResult).toBeDefined();
    expect(metaResult).toMatchObject({
      messageType: 'meta',
      telemetry: {
        typescriptVersions: ['not-detected'],
        typescriptNativePreview: false,
        esmFileCount: 0,
        cjsFileCount: 0,
        programCreation: {
          attempted: 1,
          succeeded: 1,
          failed: 0,
        },
      },
    });
  });

  it('should discover and use tsconfigs from project references', async () => {
    const baseDir = join(fixtures, 'with-references');
    const mainFile = join(baseDir, 'main.ts');
    const helperFile = join(baseDir, 'libs/helper.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir },
      {
        [mainFile]: { filePath: mainFile, fileType: 'MAIN' },
        [helperFile]: { filePath: helperFile, fileType: 'MAIN' },
      },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Both files should be analyzed
    expect(result.files[normalizeToAbsolutePath(mainFile)]).toBeDefined();
    expect(result.files[normalizeToAbsolutePath(helperFile)]).toBeDefined();

    // Should have discovered the referenced lib tsconfig
    const libTsconfigPath = join(baseDir, 'libs/tsconfig.json');
    expect(
      consoleLogMock.calls.some(
        call =>
          (call.arguments[0] as string)?.includes('Creating TypeScript') ||
          (call.arguments[0] as string)?.includes(libTsconfigPath),
      ),
    ).toBe(true);
  });

  it('should analyze files both in and outside tsconfig', async () => {
    const baseDir = join(fixtures, 'mixed-files');
    const includedFile = join(baseDir, 'included.ts');
    const excludedFile = join(baseDir, 'excluded.ts');

    const configuration = await initForTest(
      { baseDir },
      {
        [includedFile]: { filePath: includedFile, fileType: 'MAIN' },
        [excludedFile]: { filePath: excludedFile, fileType: 'MAIN' },
      },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Both files should be analyzed successfully
    const includedResult = result.files[normalizeToAbsolutePath(includedFile)];
    const excludedResult = result.files[normalizeToAbsolutePath(excludedFile)];
    expect(includedResult).toBeDefined();
    expect(excludedResult).toBeDefined();

    // Both should have S1116 issues (extra semicolons) - proving analysis worked
    expect('issues' in includedResult! && includedResult!.issues.length).toBeGreaterThan(0);
    expect('issues' in excludedResult! && excludedResult!.issues.length).toBeGreaterThan(0);

    // Verify the issues are the expected rule
    expect('issues' in includedResult! && includedResult!.issues[0].ruleId).toBe('S1116');
    expect('issues' in excludedResult! && excludedResult!.issues[0].ruleId).toBe('S1116');
  });

  it('should keep suppressed issues separate from open issues in project analysis', async () => {
    const baseDir = join(fixtures, 'no-tsconfig');
    const filePath = join(baseDir, 'suppressed.js');
    const suppressionRules: RuleConfig[] = [
      {
        key: 'S3504',
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'js',
        analysisModes: ['DEFAULT'],
      },
    ];

    const configuration = await initForTest(
      { baseDir },
      {
        [filePath]: {
          filePath,
          fileType: 'MAIN',
          fileContent: [
            '/* eslint-disable-next-line no-var -- eslint reason */',
            'var a = 1;',
            '/* eslint-disable-next-line sonarjs/S3504 -- sonar reason */',
            'var b = 2;',
            '/* eslint-disable-next-line no-var */',
            'var c = 3;',
            '/* eslint-disable-next-line sonarjs/S3504 */',
            'var d = 4;',
            'var e = 5;',
            // Keep the fixture below the var-heavy suppression threshold so one S3504 issue stays open.
            'let f = e + 1;',
            'const g = f + 1;',
            'let h = g + 1;',
            'const i = h + 1;',
            'let j = i + 1;',
          ].join('\n'),
        },
      },
    );

    const result = await analyzeProject({ rules: suppressionRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(filePath)];
    expect(fileResult).toBeDefined();
    expect('issues' in fileResult!).toBe(true);
    if ('issues' in fileResult!) {
      expect(fileResult.issues).toEqual([
        expect.objectContaining({
          ruleId: 'S3504',
          line: 9,
        }),
      ]);
      expect(fileResult.suppressedIssues).toEqual([
        expect.objectContaining({
          ruleId: 'S3504',
          line: 2,
          resolutionComment: 'eslint reason',
        }),
        expect.objectContaining({
          ruleId: 'S3504',
          line: 4,
          resolutionComment: 'sonar reason',
        }),
        expect.objectContaining({
          ruleId: 'S3504',
          line: 6,
          resolutionComment: DEFAULT_SUPPRESSED_ISSUE_RESOLUTION_COMMENT,
        }),
        expect.objectContaining({
          ruleId: 'S3504',
          line: 8,
          resolutionComment: DEFAULT_SUPPRESSED_ISSUE_RESOLUTION_COMMENT,
        }),
      ]);
    }
  });

  it('should route HTML files to HTML analyzer and include CSS issues from style blocks', async () => {
    const baseDir = join(fixtures, 'html-yaml');
    const htmlFile = join(baseDir, 'file.html');

    const htmlRules: RuleConfig[] = [
      {
        key: 'S1440',
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'js',
        analysisModes: ['DEFAULT'],
      },
    ];
    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];

    const configuration = await initForTest(
      { baseDir },
      { [htmlFile]: { filePath: htmlFile, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules: htmlRules, cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(htmlFile)];
    expect(fileResult).toBeDefined();
    expect('issues' in fileResult!).toBe(true);
    if ('issues' in fileResult!) {
      // CSS issues from <style> block should be merged into the result
      const ruleIds = fileResult.issues.map(i => i.ruleId);
      expect(ruleIds).toContain('no-extra-semicolons');
    }
  });

  it('should merge sonar-resolve comments from embedded JS and CSS for HTML files', async () => {
    const baseDir = join(fixtures, 'html-yaml');
    const htmlFile = join(baseDir, 'sonar-resolve.html');
    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];

    const configuration = await initForTest(
      { baseDir },
      {
        [htmlFile]: {
          filePath: htmlFile,
          fileType: 'MAIN',
          fileContent: [
            '<html>',
            '<script>',
            '// sonar-resolve javascript:S1116 "js reason"',
            'const x = 1;',
            '</script>',
            '<style>',
            '/* sonar-resolve css:no-extra-semicolons "css reason" */',
            'a { color: pink; }',
            '</style>',
            '</html>',
          ].join('\n'),
        },
      },
    );

    const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(htmlFile)];
    expect(fileResult).toBeDefined();
    expect('issues' in fileResult!).toBe(true);
    if ('issues' in fileResult!) {
      expect(fileResult.sonarResolveComments).toEqual([
        {
          line: 3,
          text: ' sonar-resolve javascript:S1116 "js reason"',
        },
        {
          line: 7,
          text: 'sonar-resolve css:no-extra-semicolons "css reason"',
        },
      ]);
    }
  });

  it('should not include CSS issues from style blocks for TEST HTML files', async () => {
    const baseDir = join(fixtures, 'html-yaml');
    const htmlFile = join(baseDir, 'file.html');
    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];

    const configuration = await initForTest(
      { baseDir },
      { [htmlFile]: { filePath: htmlFile, fileType: 'TEST' } },
    );

    const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(htmlFile)];
    expect(fileResult).toBeDefined();
    expect('issues' in fileResult!).toBe(true);
    if ('issues' in fileResult!) {
      const ruleIds = fileResult.issues.map(i => i.ruleId);
      expect(ruleIds).not.toContain('no-extra-semicolons');
    }
  });

  it('should collect JS/TS and CSS parsing errors for HTML files analyzed by both pipelines', async () => {
    const baseDir = join(fixtures, 'html-yaml');
    const htmlFile = join(baseDir, 'dual-parse.html');

    const htmlRules: RuleConfig[] = [
      {
        key: 'S1440',
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'js',
        analysisModes: ['DEFAULT'],
      },
    ];
    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];

    const fileContent = [
      '<html><body>',
      '<script>const broken = ;</script>',
      '<style>a {</style>',
      '</body></html>',
    ].join('\n');

    const configuration = await initForTest(
      { baseDir },
      { [htmlFile]: { filePath: htmlFile, fileType: 'MAIN', fileContent } },
    );

    const result = await analyzeProject({ rules: htmlRules, cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(htmlFile)];
    expect(fileResult).toBeDefined();
    expect('parsingErrors' in fileResult!).toBe(true);
    if ('parsingErrors' in fileResult!) {
      const parsingErrors = fileResult.parsingErrors ?? [];
      expect(parsingErrors).toHaveLength(2);
      expect(parsingErrors.map(pe => pe.language).sort()).toEqual(['css', 'js']);
      expect(parsingErrors.every(pe => pe.code === ErrorCode.Parsing)).toBe(true);
    }
  });

  it('should route YAML files to YAML analyzer', async () => {
    const baseDir = join(fixtures, 'html-yaml');
    const yamlFile = join(baseDir, 'file.yaml');

    const yamlRules: RuleConfig[] = [
      {
        key: 'S1440', // == comparison
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'js',
        analysisModes: ['DEFAULT'],
      },
    ];

    const configuration = await initForTest(
      { baseDir },
      { [yamlFile]: { filePath: yamlFile, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules: yamlRules, bundles: [] }, configuration);

    // YAML file should be analyzed
    expect(result.files[normalizeToAbsolutePath(yamlFile)]).toBeDefined();
  });

  for (const dialect of ['css', 'scss', 'sass', 'less'] as const) {
    it(`uses the general suffix list for discovery when ${dialect} suffixes are empty`, async () => {
      const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-css-dialect-'));
      try {
        for (const extension of ['css', 'scss', 'sass', 'less']) {
          fs.writeFileSync(
            path.join(baseDir, `theme.${extension}`),
            extension === 'sass' ? 'a\n  color: #ggg' : 'a { color: #ggg; }',
          );
        }
        const configuration = await initForTest({ baseDir, [`${dialect}Suffixes`]: [] });
        const result = await analyzeProject(
          {
            rules: [],
            cssRules: [{ key: 'color-no-invalid-hex', configurations: [] }],
            bundles: [],
          },
          configuration,
        );
        expect(Object.keys(result.files)).toHaveLength(dialect === 'css' ? 0 : 4);
      } finally {
        fs.rmSync(baseDir, { recursive: true, force: true });
      }
    });
  }

  it('discovers and analyzes custom stylesheet dialects with metrics and CSS-only rules', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-css-dialects-'));
    try {
      const files = {
        'plain.txt': 'a { color: #ggg; }\n@import "other";',
        'scss.custom-scss': '$name: foo; .#{$name} { color: #ggg; }',
        'sass.custom-sass': 'a\n  color: #ggg\n  background: blue',
        'less.custom-less': '.mixin(@a; @b) { color: #ggg; }',
        'plain.css.template': 'a { color: #ggg; }\n@import "other";',
        'theme.SASS.TPL': 'a\n  color: #ggg\n  background: blue',
        'theme.module.css': 'a\n  color: #ggg\n  background: blue',
        'theme.scss.tpl': '$name: foo; .#{$name} { color: #ggg; }',
        'theme.less.tpl': '.mixin(@a; @b) { color: #ggg; }',
      };
      for (const [file, code] of Object.entries(files))
        fs.writeFileSync(path.join(baseDir, file), code);
      const configuration = await initForTest({
        baseDir,
        cssSuffixes: [
          '.txt',
          '.css',
          '.css.template',
          '.custom-scss',
          '.scss.tpl',
          '.custom-sass',
          '.sass.tpl',
          '.custom-less',
          '.less.tpl',
        ],
        scssSuffixes: ['.custom-scss', '.scss.tpl'],
        sassSuffixes: ['.custom-sass', '.sass.tpl', '.module.css'],
        lessSuffixes: ['.custom-less', '.less.tpl'],
      });
      const cssRules = ['color-no-invalid-hex', 'no-invalid-position-at-import-rule'].map(key => ({
        key,
        configurations: [],
      }));
      const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);
      expect(Object.keys(result.files)).toHaveLength(Object.keys(files).length);
      for (const file of Object.keys(files)) {
        const output = result.files[normalizeToAbsolutePath(path.join(baseDir, file))];
        assert(output && !('error' in output) && 'metrics' in output && 'highlights' in output);
        expect(output.metrics?.ncloc?.length).toBeGreaterThan(0);
        expect(output.highlights?.length).toBeGreaterThan(0);
        expect(output.issues.map(issue => issue.ruleId).sort()).toEqual(
          file.startsWith('plain.')
            ? ['color-no-invalid-hex', 'no-invalid-position-at-import-rule']
            : ['color-no-invalid-hex'],
        );
      }
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  it('should route CSS files to CSS analyzer and return issues', async () => {
    const baseDir = join(fixtures, 'css');
    const cssFile = join(baseDir, 'file.css');

    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];

    const configuration = await initForTest(
      { baseDir },
      { [cssFile]: { filePath: cssFile, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(cssFile)];
    expect(fileResult).toBeDefined();
    expect('issues' in fileResult!).toBe(true);
    if ('issues' in fileResult!) {
      expect(fileResult.issues.length).toBeGreaterThan(0);
      expect(fileResult.issues[0].ruleId).toBe('no-extra-semicolons');
    }
  });

  it('should return CSS metrics and highlights for non-sonarlint mode', async () => {
    const baseDir = join(fixtures, 'css');
    const cssFile = join(baseDir, 'file.css');

    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];

    const configuration = await initForTest(
      { baseDir },
      { [cssFile]: { filePath: cssFile, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(cssFile)];
    expect(fileResult).toBeDefined();
    if (fileResult && 'metrics' in fileResult && fileResult.metrics) {
      expect(fileResult.metrics.ncloc!.length).toBeGreaterThan(0);
    }
    if (fileResult && 'highlights' in fileResult && fileResult.highlights) {
      expect(fileResult.highlights.length).toBeGreaterThan(0);
    }
  });

  it('should preserve CSS metrics when the heuristic selects test rules', async () => {
    const baseDir = join(fixtures, 'css');
    const cssFile = join(baseDir, '__tests__/heuristic.css');
    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];
    const configuration = await initForTest(
      { baseDir },
      {
        [cssFile]: {
          filePath: cssFile,
          fileType: 'MAIN',
          fileContent: 'a { color: red;; }',
        },
      },
    );

    const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);
    const fileResult = result.files[normalizeToAbsolutePath(cssFile)];

    expect(fileResult).toBeDefined();
    expect(fileResult && 'issues' in fileResult && 'metrics' in fileResult).toBe(true);
    if (fileResult && 'issues' in fileResult && 'metrics' in fileResult) {
      expect(fileResult.issues).toEqual([]);
      expect(fileResult.metrics?.ncloc).toEqual([1]);
    }
  });

  it('should analyze sass files without errors', async () => {
    const baseDir = join(fixtures, 'css');
    const sassFile = join(baseDir, 'flexbox.sass');

    const cssRules: CssRuleConfig[] = [{ key: 'block-no-empty', configurations: [] }];

    const configuration = await initForTest(
      { baseDir },
      { [sassFile]: { filePath: sassFile, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(sassFile)];
    expect(fileResult).toBeDefined();
    // Should not be a parsing error
    expect(fileResult && 'parsingErrors' in fileResult).toBe(false);
  });

  it('should return NCLOC and highlights but no issues for TEST CSS files', async () => {
    const baseDir = join(fixtures, 'css');
    const cssFile = join(baseDir, 'file.css');

    const cssRules: CssRuleConfig[] = [{ key: 'no-extra-semicolons', configurations: [] }];

    const configuration = await initForTest(
      { baseDir },
      { [cssFile]: { filePath: cssFile, fileType: 'TEST' } },
    );

    const result = await analyzeProject({ rules: [], cssRules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(cssFile)];
    expect(fileResult).toBeDefined();
    expect(
      fileResult && 'issues' in fileResult && 'metrics' in fileResult && 'highlights' in fileResult,
    ).toBe(true);
    if (
      fileResult &&
      'issues' in fileResult &&
      'metrics' in fileResult &&
      'highlights' in fileResult
    ) {
      // TEST files should have no issues (old CssRuleSensor never analyzed TEST files)
      expect(fileResult.issues).toEqual([]);
      // TEST files should still get highlighting (old CssMetricSensor did this)
      expect(fileResult.highlights?.length).toBeGreaterThan(0);
      expect(fileResult.metrics).toEqual({ ncloc: [1, 2, 3], nosonarLines: [] });
    }
  });

  it('should handle analysis errors gracefully with fileContent for non-existent paths', async () => {
    const baseDir = join(fixtures, 'basic');
    // Use fileContent for a non-existent path to test error handling
    const nonExistentFile = join(baseDir, 'does-not-exist.ts');

    // Provide fileContent so the analysis can proceed without reading disk
    const configuration = await initForTest(
      { baseDir },
      {
        [nonExistentFile]: {
          filePath: nonExistentFile,
          fileType: 'MAIN',
          fileContent: 'const x: number = 1;;',
        },
      },
    );

    // Should not throw and handle the file even if path doesn't exist
    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // File entry should exist - file was analyzed from content
    const fileResult = result.files[normalizeToAbsolutePath(nonExistentFile)];
    expect(fileResult).toBeDefined();
    // Should have an issue since the code has an extra semicolon
    expect('issues' in fileResult! && fileResult!.issues.length).toBeGreaterThan(0);
  });

  it('should skip TypeScript program creation for orphan files when createTSProgramForOrphanFiles is false', async () => {
    const baseDir = join(fixtures, 'no-tsconfig');
    const filePath = join(baseDir, 'orphan.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir, createTSProgramForOrphanFiles: false },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Should log the skipping message
    expect(
      consoleLogMock.calls.some(call =>
        (call.arguments[0] as string)?.includes('Skipping TypeScript program creation for'),
      ),
    ).toBe(true);

    // The file should still be analyzed (without type info, via analyzeWithoutProgram)
    expect(result.files[normalizeToAbsolutePath(filePath)]).toBeDefined();

    // Should log that files are analyzed without type information
    expect(
      consoleLogMock.calls.some(call =>
        (call.arguments[0] as string)?.includes('not part of any tsconfig.json'),
      ),
    ).toBe(true);

    // Should NOT log "using default options" since we skip the entry point program creation
    expect(
      consoleLogMock.calls.some(call =>
        (call.arguments[0] as string)?.includes('using default options'),
      ),
    ).toBe(false);
  });

  it('should create TypeScript program for orphan files when createTSProgramForOrphanFiles is true', async () => {
    const baseDir = join(fixtures, 'no-tsconfig');
    const filePath = join(baseDir, 'orphan.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir, createTSProgramForOrphanFiles: true },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Should log the default options message (entry point analysis runs)
    expect(
      consoleLogMock.calls.some(call =>
        (call.arguments[0] as string)?.includes('using default options'),
      ),
    ).toBe(true);

    // Should NOT log the skipping message
    expect(
      consoleLogMock.calls.some(call =>
        (call.arguments[0] as string)?.includes('Skipping TypeScript program creation for'),
      ),
    ).toBe(false);

    // File should be analyzed
    expect(result.files[normalizeToAbsolutePath(filePath)]).toBeDefined();
  });

  it('should skip all program creation when disableTypeChecking is true', async () => {
    const baseDir = join(fixtures, 'no-tsconfig');
    const filePath = join(baseDir, 'orphan.ts');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir, disableTypeChecking: true },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Should log the disableTypeChecking message
    expect(
      consoleLogMock.calls.some(call =>
        (call.arguments[0] as string)?.includes(
          'Type checking is disabled (sonar.javascript.disableTypeChecking=true)',
        ),
      ),
    ).toBe(true);

    // The file should still be analyzed (without type info)
    expect(result.files[normalizeToAbsolutePath(filePath)]).toBeDefined();
  });

  it('should report parsing errors', async () => {
    const baseDir = join(fixtures, 'parsing-error');
    const filePath = join(baseDir, 'file.js');

    const configuration = await initForTest(
      { baseDir },
      { [filePath]: { filePath, fileType: 'MAIN' } },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    const fileResult = result.files[normalizeToAbsolutePath(filePath)];
    expect(fileResult).toBeDefined();
    expect('parsingErrors' in fileResult!).toBe(true);
    if ('parsingErrors' in fileResult!) {
      const parsingErrors = fileResult.parsingErrors ?? [];
      expect(parsingErrors).toHaveLength(1);
      expect(parsingErrors[0]).toMatchObject({
        code: ErrorCode.Parsing,
        message: 'Unexpected token (3:0)',
        line: 3,
      });
    }
  });

  it('should analyze JSX cache collision fixture with mixed jsx compiler options', async () => {
    const baseDir = join(fixtures, 'jsx-cache-collision');
    const initialFile = join(baseDir, 'initial.ts');
    const triggerFile = join(baseDir, 'trigger.tsx');
    const collisionRules: RuleConfig[] = [
      {
        key: 'S1874',
        configurations: [],
        fileTypeTargets: ['MAIN'],
        language: 'ts',
        analysisModes: ['DEFAULT'],
      },
    ];

    const configuration = await initForTest({ baseDir });
    const result = await analyzeProject({ rules: collisionRules, bundles: [] }, configuration);

    const initialResult = result.files[normalizeToAbsolutePath(initialFile)];
    expect(initialResult).toBeDefined();
    expect('issues' in initialResult!).toBe(true);
    if ('issues' in initialResult!) {
      expect(initialResult.issues.some(issue => issue.ruleId === 'S1874')).toBe(true);
    }

    const triggerResult = result.files[normalizeToAbsolutePath(triggerFile)];
    expect(triggerResult).toBeDefined();
    expect('issues' in triggerResult!).toBe(true);
    if ('issues' in triggerResult!) {
      expect(triggerResult.issues.some(issue => issue.ruleId === 'S1874')).toBe(true);
    }

    expect(result.meta.telemetry?.compilerOptions.jsx).toEqual(
      expect.arrayContaining(['preserve', 'react-jsx']),
    );
  });

  it('should resolve orphan-file lib per package even when tsconfigs are present (JS-1723)', async () => {
    // Monorepo with one tsconfig-covered file (populates foundProgramOptions) plus orphan
    // JS files in nested packages with distinct Node.js signals:
    //   pkgA: @types/node ^22 → ES2024
    //   pkgB: engines.node "10" → ES2018
    // Each orphan must be analyzed under its own package's lib, not a merged/global one.
    const baseDir = join(fixtures, 'monorepo-orphan-libs');
    const coveredFile = join(baseDir, 'covered.ts');
    const orphanA = join(baseDir, 'pkgA/orphan-a.js');
    const orphanB = join(baseDir, 'pkgB/orphan-b.js');

    console.log = mock.fn(console.log);
    const consoleLogMock = (console.log as Mock<typeof console.log>).mock;

    const configuration = await initForTest(
      { baseDir, createTSProgramForOrphanFiles: true },
      {
        [coveredFile]: { filePath: coveredFile, fileType: 'MAIN' },
        [orphanA]: { filePath: orphanA, fileType: 'MAIN' },
        [orphanB]: { filePath: orphanB, fileType: 'MAIN' },
      },
    );

    const result = await analyzeProject({ rules, bundles: [] }, configuration);

    // Orphan analysis emits `Analyzing N file(s) using <label> [lib: ...]` per program.
    // tsconfig-covered analysis emits `Analyzing N file(s) from tsconfig ...` (no `using`).
    const orphanAnalyzingLogs = consoleLogMock.calls
      .map(call => call.arguments[0] as string)
      .filter(line => /Analyzing \d+ file\(s\) using .* \[lib: .*\]/.test(line));

    // The orphan phase must split into at least two programs (one per resolved lib).
    expect(orphanAnalyzingLogs.length).toBeGreaterThanOrEqual(2);

    // Distinct libs across orphan programs — assert as a set, not by order.
    const orphanLibs = new Set(
      orphanAnalyzingLogs.map(line => /\[lib: ([^\]]+)\]/.exec(line)?.[1] ?? ''),
    );
    expect(orphanLibs.size).toBeGreaterThanOrEqual(2);
    expect([...orphanLibs].some(lib => lib.includes('es2024'))).toBe(true);
    expect([...orphanLibs].some(lib => lib.includes('es2018'))).toBe(true);

    // Telemetry should record both ES versions (the tsconfig-covered file shares
    // ES2024 with pkgA from `target`, and pkgB contributes ES2018).
    const esVersions = result.meta.telemetry?.ecmaScriptVersions ?? [];
    expect(esVersions).toEqual(expect.arrayContaining(['ES2018', 'ES2024']));
  });
});
