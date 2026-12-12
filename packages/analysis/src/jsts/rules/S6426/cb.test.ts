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
import { test } from '../../../../tests/jsts/tools/testers/comment-based/checker.js';
import { rule } from './rule.js';
import { describe, it } from 'node:test';
import { join } from 'node:path';
import { DefaultParserRuleTester } from '../../../../tests/jsts/tools/testers/rule-tester.js';
import * as meta from './generated-meta.js';

describe('Rule S6426', () => {
  test(meta, rule, import.meta.dirname);

  it('detects focused RuleTester cases', () => {
    const setup =
      "import { RuleTester as Tester } from '@typescript-eslint/rule-tester'; const tester = new Tester();";
    new DefaultParserRuleTester().run('focused RuleTester cases', rule, {
      valid: [
        setup +
          "Tester.only('unused'); tester.run('rule', rule, { valid: [{ code: 'foo', only: false }], invalid: [] });",
        "import { RuleTester } from './unrelated'; new RuleTester().run('rule', rule, { valid: [RuleTester.only('foo')], invalid: [] });",
        "const suite = { only() {} }; suite.only('unrelated', () => {});",
      ].map(code => ({ code })),
      invalid: [
        setup + "tester.run('rule', rule, { valid: [Tester.only('foo')], invalid: [] });",
        "const { RuleTester } = require('eslint'); const cases = { valid: [], invalid: [{ code: 'foo', errors: 1, only: true }] }; new RuleTester().run('rule', rule, cases);",
      ].map(code => ({ code, errors: [{ messageId: 'ruleTesterFocus' }] })),
    });
  });

  it('recognizes exclusive AVA tests and preserves their other modifiers', () => {
    const filename = join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/ava/test.spec.ts',
    );
    new DefaultParserRuleTester().run('AVA exclusive tests', rule, {
      valid: [
        { code: "import check from 'ava'; check.serial.only('no dependency', () => {});" },
        { filename, code: "import test from 'ava'; other.serial.only('unrelated', () => {});" },
        { filename, code: "import check from 'ava'; check.serial('not focused', () => {});" },
      ],
      invalid: [
        ['check.only', 'check'],
        ['check.serial.only', 'check.serial'],
        ['check.serial.failing.only', 'check.serial.failing'],
      ].map(([call, replacement]) => ({
        filename,
        code: "import check from 'ava'; " + call + "('focused', ctx => ctx.pass());",
        errors: [
          {
            messageId: 'issue',
            suggestions: [
              {
                messageId: 'quickfix',
                output:
                  "import check from 'ava'; " + replacement + "('focused', ctx => ctx.pass());",
              },
            ],
          },
        ],
      })),
    });
  });
});
