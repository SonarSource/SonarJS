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
import { DefaultParserRuleTester } from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { rule } from './rule.js';
import { describe, it } from 'node:test';
import path from 'node:path';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { Linter } from 'eslint';
import { expect } from 'expect';

describe('S1607', () => {
  it('reports explicitly skipped TypeScript ESLint RuleTester cases', () => {
    const setup =
      "import { RuleTester } from '@typescript-eslint/rule-tester'; const tester = new RuleTester();";
    new DefaultParserRuleTester().run('skipped RuleTester cases', rule, {
      valid: [
        setup + "tester.run('rule', rule, { valid: [{ code: 'foo', skip: false }], invalid: [] });",
        setup +
          "tester.run('rule', rule, { valid: [{ code: 'foo', dependencyConstraints }], invalid: [] });",
        setup +
          "tester.run('rule', rule, { valid: [\n// Requires the next parser version.\n{ code: 'foo', skip: true }], invalid: [] });",
        "import { RuleTester } from 'eslint'; new RuleTester().run('rule', rule, { valid: [{ code: 'foo', skip: true }], invalid: [] });",
      ].map(code => ({ code })),
      invalid: [
        {
          code:
            setup +
            "tester.run('rule', rule, { valid: [{ code: 'foo', skip: true }], invalid: [{ code: 'bar', errors: 1, skip: true }] });",
          errors: [{ messageId: 'removeOrExplainTest' }, { messageId: 'removeOrExplainTest' }],
        },
      ],
    });
  });

  it('distinguishes skipped test declarations from Playwright runtime skips in a mixed project', t => {
    const project = fs.mkdtempSync(path.join(tmpdir(), 'sonarjs-mocha-playwright-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    fs.mkdirSync(path.join(project, '.git'));
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ devDependencies: { mocha: '^11.0.0', '@playwright/test': '^1.0.0' } }),
    );
    const filename = path.join(project, 'example.test.js');

    new DefaultParserRuleTester().run('Mocha and Playwright skips', rule, {
      valid: [
        {
          filename,
          code: `import { test } from '@playwright/test';
          test('login', async ({ browserName }) => {
            test.skip(browserName === 'webkit', 'Not supported on WebKit');
          });`,
        },
      ],
      invalid: [
        {
          filename,
          code: "test.skip('Mocha TDD test', () => {});",
          errors: [{ messageId: 'removeOrExplainTest' }],
        },
      ],
    });
  });

  it('finds a package.json above the ESLint working directory for Node tests', t => {
    const project = fs.mkdtempSync(path.join(tmpdir(), 'sonarjs-node-test-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    const cwd = path.join(project, 'app');
    fs.mkdirSync(path.join(project, '.git'));
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(project, 'package.json'), '{"private":true}');
    const filename = path.join(cwd, 'test.js');
    const code = "const test = require('node:test'); test('skipped', { skip: true }, () => {});";

    const lint = (settings: Record<string, unknown> = {}) =>
      new Linter({ cwd }).verify(
        code,
        {
          plugins: { sonarjs: { rules: { 'no-skipped-tests': rule } } },
          rules: { 'sonarjs/no-skipped-tests': 'error' },
          settings,
        },
        filename,
      );

    expect(lint().map(message => message.message)).toEqual([
      'Remove this unit test or explain why it is ignored.',
    ]);
    expect(lint({ sonarRuntime: true })).toHaveLength(0);
  });

  it('requires a reason for explicitly skipped AVA tests', () => {
    const filename = path.join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/ava/test.spec.ts',
    );
    const mixedProject = path.join(import.meta.dirname, '../S2699/jest/fixtures/ava/test.spec.ts');
    new DefaultParserRuleTester().run('AVA skipped tests', rule, {
      valid: [
        { code: "import check from 'ava'; check.serial.skip('no dependency', () => {});" },
        { filename, code: "import check from 'ava'; check.serial.todo('implement later');" },
        { filename, code: "import check from 'ava'; other.serial.skip('unrelated', () => {});" },
        {
          filename: mixedProject,
          code: "import xtest from 'ava'; xtest('runs normally', t => t.pass());",
        },
        {
          filename,
          code: "import check from 'ava';\n// Requires an API that is unavailable on this platform.\ncheck.serial.skip('calls the API', ctx => ctx.pass());",
        },
      ],
      invalid: [
        {
          filename,
          code: "import test from 'ava'; test.skip('skipped', t => t.pass());",
          errors: [{ messageId: 'removeOrExplainTest' }],
        },
        {
          filename,
          code: "const check = require('ava'); check.serial.skip('skipped', t => t.pass());",
          errors: [{ messageId: 'removeOrExplainTest' }],
        },
        {
          filename: mixedProject,
          code: "import test from 'ava'; test.skip('AVA', t => t.pass());\nit.skip('Jest', () => {});",
          errors: [{ messageId: 'removeOrExplainTest' }, { messageId: 'removeOrExplainTest' }],
        },
      ],
    });
  });

  it('S1607', () => {
    const ruleTester = new DefaultParserRuleTester();
    const noFrameworkFixture = path.join(import.meta.dirname, 'fixtures', 'test.js');

    ruleTester.run(`Tests should not be skipped without providing a reason`, rule, {
      valid: [
        {
          code: `it.skip('test', function() {});`,
          filename: noFrameworkFixture,
        },
      ],
      invalid: [],
    });
  });
});
