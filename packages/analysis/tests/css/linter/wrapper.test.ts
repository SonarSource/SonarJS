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
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { describe, it } from 'node:test';
import { expect } from 'expect';

import { rule as S5362 } from '../../../src/css/rules/S5362/rule.js';
import { LinterWrapper } from '../../../src/css/linter/wrapper.js';
import { readFile, normalizeToAbsolutePath } from '../../../../shared/src/helpers/files.js';
import { ErrorCode } from '../../../src/contracts/error.js';
import stylelint from 'stylelint';
import assert from 'node:assert/strict';

describe('LinterWrapper', () => {
  for (const code of ['ERR_SONARJS_FS_CACHE_MISS', 'ERR_SONARJS_FS_CACHE_UNSUPPORTED_OPERATION']) {
    it(`preserves ${code} for project-level recovery`, async ({ mock }) => {
      const failure = Object.assign(new Error('Context replay failed'), { code });
      mock.method(stylelint, 'lint', async () => {
        throw failure;
      });
      const linter = new LinterWrapper();
      linter.initialize([]);
      await assert.rejects(
        linter.lint(normalizeToAbsolutePath('input.css'), 'a {}'),
        error => error === failure,
      );
    });
  }

  it('still converts ordinary Stylelint failures', async ({ mock }) => {
    mock.method(stylelint, 'lint', async () => {
      throw new Error('ordinary linter failure');
    });
    const linter = new LinterWrapper();
    linter.initialize([]);
    await expect(linter.lint(normalizeToAbsolutePath('input.css'), 'a {}')).rejects.toMatchObject({
      code: ErrorCode.LinterInitialization,
      message: expect.stringContaining('ordinary linter failure'),
    });
  });

  it('resolves ignore files from the analysis root and resets that root between projects', async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'css-analysis-root-'));
    try {
      const first = normalizeToAbsolutePath(path.join(temporary, 'first'));
      const second = normalizeToAbsolutePath(path.join(temporary, 'second'));
      fs.mkdirSync(first);
      fs.mkdirSync(second);
      fs.writeFileSync(path.join(first, '.stylelintignore'), 'input.css\n');
      const linter = new LinterWrapper();
      const rules = [{ key: 'block-no-empty', configurations: [] }];
      linter.initialize(rules, first);
      expect(
        (await linter.lint(normalizeToAbsolutePath('input.css', first), 'a {}')).issues,
      ).toEqual([]);
      linter.initialize(rules, second);
      expect(
        (await linter.lint(normalizeToAbsolutePath('input.css', second), 'a {}')).issues,
      ).toHaveLength(1);
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  });

  it('preserves the default node_modules exclusion for paths containing line terminators', async () => {
    const linter = new LinterWrapper();
    linter.initialize([{ key: 'block-no-empty', configurations: [] }]);

    for (const terminator of ['\n', '\r', '\u2028', '\u2029']) {
      for (const segments of [
        [`before${terminator}dir`, 'node_modules', 'input.css'],
        ['node_modules', `after${terminator}dir`, 'input.css'],
        ['node_modules', `input${terminator}.css`],
      ]) {
        const filePath = normalizeToAbsolutePath(path.join(os.tmpdir(), ...segments));
        const result = await linter.lint(filePath, 'a {}');
        expect(result).toEqual({ issues: [], root: undefined });
      }

      const regularFile = normalizeToAbsolutePath(
        path.join(os.tmpdir(), `before${terminator}dir`, 'not_node_modules', 'input.css'),
      );
      expect((await linter.lint(regularFile, 'a {}')).issues).toHaveLength(1);
    }
  });

  it('should throw when linter is not initialized', async () => {
    const filePath = normalizeToAbsolutePath(
      path.join(import.meta.dirname, './fixtures/block.css'),
    );
    const code = await readFile(filePath);

    const linter = new LinterWrapper();
    await expect(linter.lint(filePath, code)).rejects.toMatchObject({
      code: ErrorCode.LinterInitialization,
      message: 'Linter does not exist.',
    });
  });

  it('should lint with a stylelint rule', async () => {
    const filePath = normalizeToAbsolutePath(
      path.join(import.meta.dirname, './fixtures/block.css'),
    );
    const rules = [{ key: 'block-no-empty', configurations: [] }];
    const code = await readFile(filePath);

    const linter = new LinterWrapper();
    linter.initialize(rules);
    const { issues } = await linter.lint(filePath, code);

    expect(issues).toEqual([
      {
        ruleId: 'block-no-empty',
        language: 'css',
        line: 1,
        column: 2,
        endLine: 1,
        endColumn: 5,
        message: 'Empty block',
      },
    ]);
  });

  it('should lint with an internal rule', async () => {
    const filePath = normalizeToAbsolutePath(path.join(import.meta.dirname, './fixtures/calc.css'));
    const rules = [{ key: S5362.ruleName, configurations: [] }];
    const code = await readFile(filePath);

    const linter = new LinterWrapper();
    linter.initialize(rules);
    const { issues } = await linter.lint(filePath, code);

    expect(issues).toEqual([
      {
        ruleId: S5362.ruleName,
        language: 'css',
        line: 1,
        column: 5,
        endLine: 1,
        endColumn: 28,
        message: `Fix this malformed 'calc' expression.`,
      },
    ]);
  });

  it('should lint with a configured rule', async () => {
    const filePath = normalizeToAbsolutePath(
      path.join(import.meta.dirname, './fixtures/font-family.css'),
    );
    const rules = [
      {
        key: 'font-family-no-missing-generic-family-keyword',
        configurations: [true, { ignoreFontFamilies: ['foo'] }],
      },
    ];
    const code = await readFile(filePath);

    const linter = new LinterWrapper();
    linter.initialize(rules);
    const { issues } = await linter.lint(filePath, code);

    expect(issues).toEqual([
      {
        ruleId: 'font-family-no-missing-generic-family-keyword',
        language: 'css',
        line: 2,
        column: 17,
        endLine: 2,
        endColumn: 20,
        message: 'Missing generic font family',
      },
    ]);
  });

  it('should omit end positions when they exceed line length (empty file)', async () => {
    const filePath = normalizeToAbsolutePath(
      path.join(import.meta.dirname, './fixtures/empty.css'),
    );
    const rules = [{ key: 'no-empty-source', configurations: [] }];
    const code = await readFile(filePath);

    const linter = new LinterWrapper();
    linter.initialize(rules);
    const { issues } = await linter.lint(filePath, code);

    // Stylelint reports line:1, column:1, endLine:1, endColumn:2 for empty files.
    // End positions are omitted because endColumn would exceed the line length (0 chars).
    expect(issues).toEqual([
      {
        ruleId: 'no-empty-source',
        language: 'css',
        line: 1,
        column: 0,
        message: 'Empty source',
      },
    ]);
  });

  it('should not lint with a disabled rule', async () => {
    const filePath = normalizeToAbsolutePath(
      path.join(import.meta.dirname, './fixtures/block.css'),
    );
    const rules = [];
    const code = await readFile(filePath);

    const linter = new LinterWrapper();
    linter.initialize(rules);
    const { issues } = await linter.lint(filePath, code);

    expect(issues).toHaveLength(0);
  });

  it('should use TEST config when linting TEST files without per-call config', async () => {
    const filePath = normalizeToAbsolutePath(
      path.join(import.meta.dirname, './fixtures/block.css'),
    );
    const rules = [{ key: 'block-no-empty', configurations: [] }];
    const code = await readFile(filePath);

    const linter = new LinterWrapper();
    linter.initialize(rules);
    const { issues } = await linter.lint(filePath, code, 'TEST');

    expect(issues).toHaveLength(0);
  });
  describe('ignores previous source map annotations that are not valid maps', () => {
    // Bundler runtimes build CSS source map annotations from string literals in inline scripts.
    const bundlerRuntime =
      '"/*# sourceMappingURL=data:application/json;charset=utf-8;base64,".concat(base64, " */")';
    const bogusAnnotation = '/*# sourceMappingURL=data:application/json;base64,hello-world */';
    const rules = [{ key: 'color-no-invalid-hex', configurations: [] }];
    const cases = [
      {
        name: 'an inline script of an HTML file',
        file: 'index.html',
        code: `<style>a { color: #ggg }</style>\n<script>var m = ${bundlerRuntime};</script>`,
        line: 1,
      },
      {
        name: 'a style block of an HTML file',
        file: 'index.html',
        code: `<style>a { color: #ggg }\n${bogusAnnotation}</style>`,
        line: 1,
      },
      {
        name: 'a Sass style block of an HTML file',
        file: 'index.html',
        code: `<style lang="sass">\na\n  color: #ggg ${bogusAnnotation}\n</style>`,
        line: 3,
      },
      {
        name: 'a CSS file',
        file: 'input.css',
        code: `a { color: #ggg }\n${bogusAnnotation}`,
        line: 1,
      },
      {
        name: 'an SCSS file',
        file: 'input.scss',
        code: `a { color: #ggg }\n${bogusAnnotation}`,
        line: 1,
      },
      {
        name: 'a Less file',
        file: 'input.less',
        code: `a { color: #ggg }\n${bogusAnnotation}`,
        line: 1,
      },
      // On the declaration line, the annotation also reaches the Sass fragment parser.
      {
        name: 'a Sass file',
        file: 'input.sass',
        code: `a\n  color: #ggg ${bogusAnnotation}\n`,
        line: 2,
      },
    ];
    for (const { name, file, code, line } of cases) {
      it(`in ${name}`, async () => {
        const linter = new LinterWrapper();
        linter.initialize(rules);
        const { issues } = await linter.lint(normalizeToAbsolutePath(file), code);
        expect(issues).toEqual([expect.objectContaining({ ruleId: 'color-no-invalid-hex', line })]);
      });
    }
  });

  it('reports syntax errors in templated style attributes', async () => {
    const linter = new LinterWrapper();
    linter.initialize([{ key: 'color-no-invalid-hex', configurations: [] }]);
    const { issues } = await linter.lint(
      normalizeToAbsolutePath('index.html'),
      '<div style="color: {{ theme.color }}; broken;"></div>',
    );
    expect(issues).toEqual([
      expect.objectContaining({ ruleId: 'CssSyntaxError', message: 'Unknown word broken' }),
    ]);
  });
});
