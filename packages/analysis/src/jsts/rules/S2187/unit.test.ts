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
import {
  DefaultParserRuleTester,
  NoTypeCheckingRuleTester,
} from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { join } from 'node:path';
import { rule } from './rule.js';
import { describe, it } from 'node:test';

describe('S2187', () => {
  it('finds RuleTester cases without relying on the receiver name', () => {
    const setup = "import { RuleTester as Tester } from '@typescript-eslint/rule-tester';";
    const valid = [
      setup +
        "const checker = new Tester(); suite('rule', () => { checker.run('rule', rule, { valid: ['foo'], invalid: [] }); });",
      "const { RuleTester } = require('eslint'); new RuleTester().run('rule', rule, { valid: [], invalid: [{ code: 'foo', errors: 1 }] });",
      setup + "const checker = new Tester(); checker.run('rule', rule, importedCases);",
      setup +
        "const checker = new Tester(); const alias = checker; alias.run('rule', rule, { valid, invalid: [] } as const);",
    ];
    const invalid = [
      setup +
        "const ruleTester = new Tester(); ruleTester.run('rule', rule, { valid: [], invalid: [] });",
      setup + "new Tester(); suite('rule', () => { setup(() => {}); });",
      'const ruleTester = { run() {} }; ruleTester.run();',
      "import { RuleTester } from './unrelated'; new RuleTester().run('rule', rule, { valid: ['foo'], invalid: [] });",
    ];
    const filename = 'example.test.ts';
    new NoTypeCheckingRuleTester().run('RuleTester registrations', rule, {
      valid: valid.map(code => ({ code, filename })),
      invalid: invalid.map(code => ({ code, filename, errors: [{ messageId: 'missingTest' }] })),
    });
  });

  it('accepts unknown case lists from custom RuleTester wrappers', () => {
    const setup =
      "import { RuleTester } from '../rule-tester'; import cases from './cases'; " +
      'const ruleTester = new RuleTester(); ';
    const filename = 'example.test.ts';

    new DefaultParserRuleTester().run('custom RuleTester case lists', rule, {
      valid: ['cases', 'getCases()', '{ ...cases }'].map(options => ({
        filename,
        code: setup + "ruleTester.run('my-rule', rule, " + options + ');',
      })),
      invalid: [
        {
          filename,
          code: setup + "ruleTester.run('my-rule', rule, { valid: [], invalid: [] });",
          errors: [{ messageId: 'missingTest' }],
        },
      ],
    });
  });

  it('counts a local case array as empty only when it cannot have changed', () => {
    const setup =
      "import { RuleTester } from '@typescript-eslint/rule-tester'; const tester = new RuleTester(); ";
    const run = "tester.run('rule', rule, { valid: cases, invalid: [] });";
    const filename = 'example.test.ts';
    new NoTypeCheckingRuleTester().run('empty local case arrays', rule, {
      valid: [
        setup + "const cases = []; cases.push('foo'); " + run,
        setup + 'const cases = []; populate(cases); ' + run,
        setup + 'const cases = []; const alias = cases; alias[0] = "foo"; ' + run,
        setup + 'export const cases = []; ' + run,
        setup +
          "const options = { valid: [], invalid: [] }; options.valid.push('foo'); tester.run('rule', rule, options);",
      ].map(code => ({ code, filename })),
      invalid: [
        setup + 'const cases = []; ' + run,
        setup +
          "const cases: string[] = []; tester.run('rule', rule, { valid: cases, invalid: cases });",
      ].map(code => ({ code, filename, errors: [{ messageId: 'missingTest' }] })),
    });
  });

  it('recognizes AVA test declarations', () => {
    const filename = join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/ava/test.spec.ts',
    );
    new DefaultParserRuleTester().run('AVA declarations', rule, {
      valid: [
        "import test from 'ava'; test.serial('serial', t => t.pass());",
        "import check from 'ava'; check.serial.failing.only('known failure', t => t.fail());",
        "const check = require('ava'); check.serial.skip('skipped', () => {});",
        "import check from 'ava'; check.serial.todo('later');",
        "import check from 'ava'; check(check.macro(t => t.pass()));",
      ].map(code => ({ code, filename })),
      invalid: [
        "import test from 'ava'; test.serial.before(t => t.log('setup'));",
        "import test from 'ava'; test.macro(t => t.pass());",
        "import test from 'ava'; test.serial();",
        "import test from 'ava'; function helper(test) { test.serial('unrelated', () => {}); }",
      ].map(code => ({ code, filename, errors: [{ messageId: 'missingTest' }] })),
    });
  });

  it('resolves AVA TypeScript aliases and requires a declared dependency', () => {
    const filename = join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/ava/test.spec.ts',
    );
    new NoTypeCheckingRuleTester().run('AVA import binding and dependency', rule, {
      valid: [
        "import anyTest, { type TestFn } from 'ava'; const check = anyTest as TestFn<{ value: number }>;",
        "const check = require('ava') as import('ava').TestFn<{ value: number }>;",
        "const anyTest = require('ava'); const check = anyTest as import('ava').TestFn<{ value: number }>;",
      ].map(setup => ({ filename, code: setup + "check.serial('adds', t => t.pass());" })),
      invalid: [
        {
          filename: 'no-ava-dependency.spec.js',
          code: "import test from 'ava'; test.serial('no dependency', t => t.pass());",
          errors: [{ messageId: 'missingTest' }],
        },
        {
          filename,
          code: "test.serial('no import', t => t.pass());",
          errors: [{ messageId: 'missingTest' }],
        },
      ],
    });
  });

  it('S2187', () => {
    const ruleTester = new DefaultParserRuleTester();
    ruleTester.run('Test files should contain at least one test case', rule, {
      valid: [
        {
          code: `
        /* a test file using 'it' */
        it('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a test file using 'it.only' */
        it.only('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a test file using 'test' */
        test('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a test file using 'test.only' */
        test.only('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a spec file using 'it' */
        it('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.spec.js',
        },
        {
          code: `
        /* a Cypress file using 'specify' */
        specify('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.cy.js',
        },
        {
          code: `
        /* a spec file using 'specify.skip' */
        specify.skip('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.spec.js',
        },
        {
          code: `
        /* a Cypress file using 'specify.only' */
        specify.only('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.cy.ts',
        },
        {
          code: `
        /* a spec file using 'xspecify' */
        xspecify('1 + 2 should give 3', () => {
            expect(1 + 2).toBe(3)
        });`,
          filename: 'foo.spec.js',
        },
        {
          code: `test.for([
          [1, 1, 2],
          [1, 2, 3],
          [2, 1, 3],
        ])('add(%i, %i) -> %i', ([a, b, expected]) => {
          expect(a + b).toBe(expected)
        })`,
          filename: 'foo.spec.js',
        },
        {
          code: `
        /* a test file using 'test.skipIf' from Vitest */
        test.skipIf(isWindows)('uses POSIX paths', () => {
            expect(path).toBe('/tmp')
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a test file using 'test.fails' from Vitest */
        test.fails('documents a known failure', () => {
            expect(fn).toThrow()
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a test file using 'test.skip' from Playwright */
        test.skip('should do something', async ({ page }) => {
            await page.goto('https://example.com')
        });`,
          filename: 'foo.spec.ts',
        },
        {
          code: `
        /* a test file using 'test.fixme' from Playwright */
        test.fixme('should do something', async ({ page }) => {
            await page.goto('https://example.com')
        });`,
          filename: 'foo.spec.ts',
        },
        {
          code: `
        /* a test file using 'test.fail' from Playwright */
        test.fail('should do something', async ({ page }) => {
            await page.goto('https://example.com')
        });`,
          filename: 'foo.spec.ts',
        },
        {
          code: `
        /* a test file using 'test.fixme' with a template-literal title from Playwright */
        test.fixme(\`should do something\`, async ({ page }) => {
            await page.goto('https://example.com')
        });`,
          filename: 'foo.spec.ts',
        },
        {
          code: `
        /* a test file using 'test.prop' from @fast-check/vitest */
        test.prop([fc.string(), fc.string(), fc.string()])('should detect substrings', (a, b, c) => {
            expect((a + b + c).includes(b)).toBe(true)
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a test file using 'it.prop' from @fast-check/vitest */
        it.prop([fc.nat()])('should be positive', (n) => {
            expect(n).toBeGreaterThanOrEqual(0)
        });`,
          filename: 'foo.test.js',
        },
        {
          code: `
        /* a Deno test file using 'Deno.test' */
        Deno.test('1 + 2 should give 3', async () => {
            assertEquals(1 + 2, 3);
        });`,
          filename: 'foo.test.ts',
        },
        {
          code: `
        /* a Deno test file using 'Deno.test.only' */
        Deno.test.only('1 + 2 should give 3', async () => {
            assertEquals(1 + 2, 3);
        });`,
          filename: 'foo.test.ts',
        },
        {
          code: `
        /* a Deno test file using 'Deno.test.ignore' */
        Deno.test.ignore('1 + 2 should give 3', async () => {
            assertEquals(1 + 2, 3);
        });`,
          filename: 'foo.test.ts',
        },
        {
          code: `
        const ruleTester = new NoTypeCheckingRuleTester();
        ruleTester.run('Sections of code should not be commented out', rule, {
          valid: [
            {}
          ],
        });`,
          filename: 'unit.test.ts',
        },
        {
          code: `
        /* a test file using 'it.each' with tagged template literals */
                it.each\`
            text          | expected
            ${'00003000'} | ${'3000'}
            ${'00003030'} | ${'3030'}
        \`('it should do something: $text', ({ text, expected }) => {
            const result = TextUtils.doSomething(text);
            expect(result).toStrictEqual(expected);
        });
        
        test.each\`
          a    | b    | expected
          ${1} | ${1} | ${2}
          ${1} | ${2} | ${3}
          ${2} | ${1} | ${3}
        \`('returns $expected when $a is added to $b', ({a, b, expected}) => {
          expect(a + b).toBe(expected);
        });`,
          filename: 'foo.test.js',
        },
      ],
      invalid: [
        {
          // Applicability is decided before the rule runs, so the rule itself ignores the filename.
          code: `/* empty file */`,
          filename: 'foo.js',
          errors: 1,
        },
        {
          code: `/* empty test file */`,
          filename: 'foo.test.js',
          errors: [
            {
              message: 'Add some tests to this file or delete it.',
              line: 0,
              column: 1,
            },
          ],
        },
        {
          code: `/* empty spec file */`,
          filename: 'foo.spec.js',
          errors: 1,
        },
        {
          code: `/* empty Cypress test file */`,
          filename: 'foo.cy.ts',
          errors: 1,
        },
        {
          code: `test.skip(browserName === 'webkit', 'reason');`,
          filename: 'foo.spec.ts',
          errors: 1,
        },
        {
          code: `test.skip(({ browserName }) => browserName === 'webkit', 'reason');`,
          filename: 'foo.spec.ts',
          errors: 1,
        },
        {
          code: `test.fail(browserName === 'webkit', 'reason');`,
          filename: 'foo.spec.ts',
          errors: 1,
        },
        {
          code: `it['coverage']();`,
          filename: 'foo.spec.js',
          errors: 1,
        },
      ],
    });
  });
});
