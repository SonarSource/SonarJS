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
import { rule } from './rule.js';
import {
  DefaultParserRuleTester,
  RuleTester,
} from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { describe, it } from 'node:test';
import path from 'node:path';

describe('S3403', () => {
  it('S3403', () => {
    const ruleTesterJs = new DefaultParserRuleTester();
    ruleTesterJs.run(
      'Strict equality operators should not be used with dissimilar types  [js]',
      rule,
      {
        valid: [
          {
            code: `'str' === false; // not reported without type information`,
          },
        ],
        invalid: [],
      },
    );

    const ruleTesterTs = new RuleTester();
    const strictProject = path.join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/tsconfig.strict.json',
    );
    ruleTesterTs.run(
      `Strict equality operators should not be used with dissimilar types [ts]`,
      rule,
      {
        valid: [
          {
            code: `
        let str = 'str', num = 5;
        str == num;`,
          },
          {
            code: `
        let str = 'str', num = 5;
        str != num;`,
          },
          {
            code: `
        let n = 4, m = 5;
        n === m;`,
          },
          {
            code: `
        let n = 4, m = 5;
        n !== m;`,
          },
          {
            code: `
        let s = 'hello', t = 'world';
        s === t;`,
          },
          {
            code: `
        let s = 'hello', t = 'world';
        s !== t;`,
          },
          {
            code: `
        let b = true, v = false;
        b === v;`,
          },
          {
            code: `
        let b = true, v = false;
        b !== v;`,
          },
          {
            code: `
        let o = {}, p = { prop: 1 };
        o === p;`,
          },
          {
            code: `
        let o = {}, p = { prop: 1 };
        o !== p;`,
          },
          {
            code: `
        let whatever, anything;
        whatever === anything;`,
          },
          {
            code: `
        let whatever, anything;
        whatever !== anything;`,
          },
          {
            code: `
        let str = 'str';
        str === any;`,
          },
          {
            code: `
        let str = 'str';
        str !== any;`,
          },
          {
            code: `
        let str = 'str', nulll = null;
        str == nulll;`,
          },
          {
            code: `
        let str = 'str', undefinedd = undefed;
        str !== undefinedd;`,
          },
          {
            code: `
        let union: (string|boolean);
        let str: string;
        union === str;`,
          },
          {
            code: `
        let union: (string|boolean);
        let str: string;
        str === union;`,
          },
          {
            code: `
        class MyClass {
          m() {
            let that = new MyClass();
            return this === that;
          }
        }`,
          },
          {
            code: `
        let str = 'str', obj = {};
        str === obj;`,
          },
          {
            code: `
        let str = 'str', obj = {};
        str !== obj;`,
          },
          {
            // Defensive check on indexed access can be intentional in strict TS configurations.
            code: `
      const items = ['a'];
      if (items[0] === undefined) {
        doSomething();
      }
      function doSomething() {}
      `,
            languageOptions: {
              parserOptions: {
                project: strictProject,
              },
            },
          },
          {
            code: `
      const foo = Symbol('foo');
      const symbols = [ foo ];
      symbols.filter(symbol => symbol !== foo);
      `,
          },
          {
            // JS-619: FP when comparing generic indexed access with literal
            code: `
      class Foo<T extends Record<string, unknown>> {
        constructor(private readonly foo: T) {}
        reproduction<Key extends keyof T>(key: Key) {
          return this.foo[key] === 'foo';
        }
      }
      `,
          },
          {
            // JS-619: FP when comparing type parameter with literal
            code: `
      function compare<T>(value: T) {
        return value === 'test';
      }
      `,
          },
          {
            // JS-619: FP when comparing unknown with literal
            code: `
      function compareUnknown(value: unknown) {
        return value === 42;
      }
      `,
          },
        ],
        invalid: [
          {
            code: `
        let str = 'str', num = 5;
        str === num;`,
            errors: [
              {
                message: JSON.stringify({
                  message: `Remove this "===" check; it will always be false. Did you mean to use "=="?`,
                  secondaryLocations: [
                    {
                      column: 8,
                      line: 3,
                      endColumn: 11,
                      endLine: 3,
                    },
                    {
                      column: 16,
                      line: 3,
                      endColumn: 19,
                      endLine: 3,
                    },
                  ],
                }),
                line: 3,
                column: 13,
                endLine: 3,
                endColumn: 16,
                suggestions: [
                  {
                    desc: 'Replace "===" with "=="',
                    output: `
        let str = 'str', num = 5;
        str == num;`,
                  },
                ],
              },
            ],
            settings: { sonarRuntime: true },
          },
          {
            code: `
        let str = 'str', num = 5;
        str !== num;`,
            errors: 1,
          },
          {
            code: `
        let str = 'str', bool = false;
        str === bool;`,
            errors: 1,
          },
          {
            code: `
        let str = 'str', bool = false;
        str !== bool;`,
            errors: 1,
          },
          {
            code: `'foo' !== {};`,
            errors: [
              {
                message:
                  'Remove this "!==" check; it will always be true. Did you mean to use "!="?',
                suggestions: [
                  {
                    desc: 'Replace "!==" with "!="',
                    output: `'foo' != {};`,
                  },
                ],
              },
            ],
          },
          {
            code: `
      const s: string = 'a';
      if (s === undefined) {
        doSomething();
      }
      function doSomething() {}
      `,
            languageOptions: {
              parserOptions: {
                project: strictProject,
              },
            },
            errors: 1,
          },
        ],
      },
    );

    const strictTester = new RuleTester({ parserOptions: { project: strictProject } });
    strictTester.run('Strict comparisons with unions', rule, {
      valid: [
        `function isSentBy(sentBy: number | null, user: { id: number } | null) {
          return sentBy === user?.id;
        }`,
        `function compare(a: string | { id: number }, b: number | { id: number; name: string }) {
          return a !== b;
        }`,
        `function compare<T>(a: T | null, b: number) { return a === b; }`,
        `function compare<T, K extends keyof T>(a: T[K] | null, b: number) { return a !== b; }`,
        `function compare(a: { id: number | null }, b: { id: number | undefined }) {
          return a === b;
        }`,
        `function compare(a: (number | null)[], b: (number | undefined)[]) { return a !== b; }`,
        `function compare(a: [number | null], b: [number | undefined]) { return a === b; }`,
        `function compare(a: () => number | null, b: () => number | undefined) { return a !== b; }`,
        `function compare(a: Promise<number | null>, b: Promise<number | undefined>) {
          return a === b;
        }`,
      ].map(code => ({ code })),
      invalid: [
        {
          code: `function compare(a: number | null, b: string | undefined) {
            return [a === b, a !== b];
          }`,
          errors: 2,
        },
        {
          code: `function compare<T extends number>(a: T | null, b: string | undefined) {
            return a !== b;
          }`,
          errors: 1,
        },
        {
          code: `function compare(
            a: { id: number | null },
            b: { id: number | undefined },
            c: { id: string | undefined },
          ) {
            return a === b || a === c;
          }`,
          errors: 1,
        },
      ],
    });
  });
});
