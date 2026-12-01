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
  RuleTester,
} from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { rule } from './rule.js';
import { rules as tsEslintRules } from '../external/typescript-eslint/index.js';
import { describe, it } from 'node:test';
import path from 'node:path';
import type { Rule } from 'eslint';

const upstreamRule = tsEslintRules['prefer-optional-chain'];

// Sentinel: verify that the upstream ESLint rule still raises on the patterns our fix suppresses.
// If this test starts failing, the interceptor can be safely removed.
describe('S6582 upstream sentinel', () => {
  it('upstream prefer-optional-chain raises on typed-context patterns that our fix suppresses', () => {
    const ruleTester = new RuleTester({
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures'),
      },
    });
    ruleTester.run('prefer-optional-chain', upstreamRule, {
      valid: [],
      invalid: [
        {
          // return type 'number | null' excludes undefined — suppressed by fix, raised by upstream
          code: `function getLen(arr: string[] | null): number | null { return arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // variable typed as 'number | null' excludes undefined — suppressed by fix, raised by upstream
          code: `function f(a: number[] | null) { const x: number | null = a && a.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
      ],
    });
  });
});

describe('S6582 defensive guard fallback paths', () => {
  const fixtureFile = path.join(import.meta.dirname, 'fixtures/index.ts');
  const ruleTesterOptions = {
    parserOptions: {
      project: './tsconfig.json',
      tsconfigRootDir: path.join(import.meta.dirname, 'fixtures'),
    },
  };
  // Code that reliably triggers prefer-optional-chain in a boolean context (no suppression normally)
  const triggerCode = `function f(arr: string[] | null) { if (arr && arr.length) {} }`;

  it('reports when report descriptor has no loc (defensive !loc fallback)', () => {
    const noLocRule: Rule.RuleModule = {
      meta: rule.meta,
      create(context) {
        const originalCreate = upstreamRule.create;
        upstreamRule.create = interceptedContext => ({
          LogicalExpression(node) {
            interceptedContext.report({
              node,
              message:
                'Prefer using an optional chain expression instead, as it is more concise and easier to read.',
            });
          },
        });

        try {
          return rule.create(context);
        } finally {
          upstreamRule.create = originalCreate;
        }
      },
    };

    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582-no-loc', noLocRule, {
      valid: [],
      invalid: [{ code: triggerCode, filename: fixtureFile, errors: 1 }],
    });
  });

  it('reports when getNodeByRangeIndex returns null (defensive !node fallback)', () => {
    // Wrap sourceCode in a Proxy that overrides getNodeByRangeIndex to return null.
    // The S6582 callback falls back to ctx.report when it can't find the AST node,
    // exercising the defensive guard at lines 84-85 of rule.ts.
    const noNodeRule: Rule.RuleModule = {
      meta: rule.meta,
      create(context) {
        // Use Proxy to intercept getNodeByRangeIndex without mutating the non-extensible
        // sourceCode object. Reflect.get(target, prop, target) is used for all other
        // properties to satisfy Proxy invariants for non-configurable data properties.
        const wrappedSourceCode = new Proxy(context.sourceCode, {
          get(target, prop) {
            if (prop === 'getNodeByRangeIndex') return () => null;
            return Reflect.get(target, prop, target);
          },
        });
        // Use Reflect.get(target, prop, receiver) for the context proxy so that
        // non-configurable data properties (like 'report') satisfy Proxy invariants.
        const wrappedContext = new Proxy(context, {
          get(target, prop, receiver) {
            if (prop === 'sourceCode') return wrappedSourceCode;
            return Reflect.get(target, prop, receiver);
          },
        });
        return rule.create(wrappedContext as Rule.RuleContext);
      },
    };

    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582-no-node', noNodeRule, {
      valid: [],
      invalid: [{ code: triggerCode, filename: fixtureFile, errors: 1 }],
    });
  });

  it('reports when esTreeNodeToTSNodeMap.get returns undefined (defensive !tsNode fallback)', () => {
    // Patch esTreeNodeToTSNodeMap.get to return undefined for LogicalExpression nodes.
    // The S6582 callback walks the AST up to the LogicalExpression and looks it up;
    // the upstream rule looks up Identifier/MemberExpression nodes for type checking.
    // Returning undefined only for LogicalExpression exercises the guard at lines 93-94 of rule.ts
    // while leaving the upstream rule's type checks unaffected.
    const noTsNodeRule: Rule.RuleModule = {
      meta: rule.meta,
      create(context) {
        const services = context.sourceCode.parserServices;
        if (services?.esTreeNodeToTSNodeMap) {
          const origGet = services.esTreeNodeToTSNodeMap.get.bind(services.esTreeNodeToTSNodeMap);
          services.esTreeNodeToTSNodeMap.get = (node: Rule.Node) => {
            if (node.type === 'LogicalExpression') return undefined;
            return origGet(node);
          };
        }
        return rule.create(context);
      },
    };

    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582-no-ts-node', noTsNodeRule, {
      valid: [],
      invalid: [{ code: triggerCode, filename: fixtureFile, errors: 1 }],
    });
  });
});

describe('S6582 with strict: true (no explicit strictNullChecks)', () => {
  it('suppresses false positives when only strict: true is set — strict implies strictNullChecks', () => {
    const ruleTester = new RuleTester({
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures/strict-mode'),
      },
    });
    ruleTester.run('S6582', rule, {
      valid: [
        {
          // FP: return type 'number | null' excludes undefined — strict: true implies strictNullChecks
          code: `function getLen(arr: string[] | null): number | null { return arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/strict-mode/index.ts'),
        },
      ],
      invalid: [
        {
          code: `function f(n: number | null): string { return (n && n.toFixed()) || ''; }`,
          filename: path.join(import.meta.dirname, 'fixtures/strict-mode/index.ts'),
          output: null,
          errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
        },
        {
          // boolean context (if-condition): no contextual type — optional chaining is type-safe
          code: `function f(arr: string[] | null) { if (arr && arr.length) {} }`,
          filename: path.join(import.meta.dirname, 'fixtures/strict-mode/index.ts'),
          errors: 1,
        },
        {
          code: `function f(item: any): unknown { return (item && item.constructor) || 'fallback'; }`,
          filename: path.join(import.meta.dirname, 'fixtures/strict-mode/index.ts'),
          output: null,
          errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
        },
        {
          code: `function use(x: number) {} function f(arr: string[] | null) { use((arr && arr.length) || 0); }`,
          filename: path.join(import.meta.dirname, 'fixtures/strict-mode/index.ts'),
          output: `function use(x: number) {} function f(arr: string[] | null) { use((arr?.length) || 0); }`,
          errors: 1,
        },
      ],
    });
  });
});

describe('S6582 without strictNullChecks', () => {
  it('delegates when strictNullChecks is false despite strict: true', () => {
    const ruleTester = new RuleTester({
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures/no-strict-null-checks'),
      },
    });
    ruleTester.run('S6582', rule, {
      valid: [],
      invalid: [
        {
          // The explicit strictNullChecks override disables contextual checks.
          code: `function getLen(arr: string[] | null): number | null { return arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/no-strict-null-checks/index.ts'),
          errors: 1,
        },
      ],
    });
  });
});

describe('S6582 with implicit TypeScript 6 strictNullChecks', () => {
  it('suppresses null guards and keeps valid reports without unsafe fixes', () => {
    const fixtureDir = path.join(import.meta.dirname, 'fixtures/implicit-strict');
    const filename = path.join(fixtureDir, 'index.ts');
    const ruleTester = new RuleTester({
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: fixtureDir },
    });
    ruleTester.run('S6582 implicit strict null checks', rule, {
      valid: [
        {
          code: `function getLen(arr: string[] | null): number | null { return arr && arr.length; }`,
          filename,
        },
        {
          code: `function f<T extends { a: number } | null>(x: T): number | null { return x && x.a; }`,
          filename,
        },
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b || a.length !== b.length) {} }`,
          filename,
        },
        {
          code: `function use(x: number | null) {} function f(arr: string[] | null, flag: number | null) { use(flag || (arr && arr.length)); }`,
          filename,
        },
      ],
      invalid: [
        {
          code: `function f(x: number | null, y: object): string { return (y && (x && x.toString())) || 'none'; }`,
          filename,
          output: null,
          errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
        },
        {
          code: `function f(arr: string[] | null) { if (arr && arr.length) {} }`,
          filename,
          errors: 1,
        },
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b) return; if (!a || !b || a.length !== b.length) {} }`,
          filename,
          output: null,
          errors: 1,
        },
        {
          code: `function use(x: number) {} function f(arr: string[] | null) { use((arr && arr.length) ?? 0); }`,
          filename,
          output: `function use(x: number) {} function f(arr: string[] | null) { use((arr?.length) ?? 0); }`,
          errors: 1,
        },
        {
          code: `function use(x: number | null) {} function f(arr: string[] | null, flag: number | null) { use(flag || ((arr && arr.length) ?? 0)); }`,
          filename,
          output: `function use(x: number | null) {} function f(arr: string[] | null, flag: number | null) { use(flag || ((arr?.length) ?? 0)); }`,
          errors: 1,
        },
        {
          code: `interface Node { parent?: Node } function parent(node: Node): Node { return node && node.parent; }`,
          filename,
          output: `interface Node { parent?: Node } function parent(node: Node): Node { return node?.parent; }`,
          errors: 1,
        },
        {
          code: `function f(x: { name: string }, y: object | null): string { return (y && (x && x.name)) || 'none'; }`,
          output: `function f(x: { name: string }, y: object | null): string { return (y && x?.name) || 'none'; }`,
          filename,
          errors: 1,
        },
      ],
    });
  });
});

describe('S6582 JavaScript with implicit TypeScript 6 strictNullChecks', () => {
  it('keeps reports without unsafe fixes when strict options are absent', () => {
    const fixtureDir = path.join(import.meta.dirname, 'fixtures/implicit-strict-js');
    const ruleTester = new RuleTester({
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: fixtureDir },
    });
    ruleTester.run('S6582 JavaScript implicit strict null checks', rule, {
      valid: [],
      invalid: [
        {
          code: `var counts; function getCount(name) { return (counts && counts.get(name)) || 0; }`,
          filename: path.join(fixtureDir, 'index.js'),
          output: null,
          errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
        },
      ],
    });
  });
});

describe('S6582 JavaScript with explicit strictNullChecks', () => {
  it('keeps the existing contextual check', () => {
    const fixtureDir = path.join(import.meta.dirname, 'fixtures/explicit-strict-js');
    const ruleTester = new RuleTester({
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: fixtureDir },
    });
    ruleTester.run('S6582 JavaScript explicit strict null checks', rule, {
      valid: [
        {
          code: `/** @param {string[] | null} arr @returns {number | null} */ function getLen(arr) { return arr && arr.length; }`,
          filename: path.join(fixtureDir, 'index.js'),
        },
      ],
      invalid: [
        {
          code: `/** @param {any} item */ function f(item) { return (item && item.constructor) || 'fallback'; }`,
          filename: path.join(fixtureDir, 'index.js'),
          output: null,
          errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
        },
      ],
    });
  });
});

describe('S6582 with multiple nullable subjects in comparison', () => {
  const fixtureFile = path.join(import.meta.dirname, 'fixtures/index.ts');
  const ruleTesterOptions = {
    parserOptions: {
      project: './tsconfig.json',
      tsconfigRootDir: path.join(import.meta.dirname, 'fixtures'),
    },
  };

  it('does not report when the comparison has more than one distinct nullable subject', () => {
    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582', rule, {
      valid: [
        {
          // Two nullable subjects: a and b. No clean single optional-chain form exists.
          // The partial fix `a.length !== b?.length` is unreadable and misleads customers
          // into writing `a?.length !== b?.length` which silently changes semantics.
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b || a.length !== b.length) {} }`,
          filename: fixtureFile,
        },
        {
          // Same with undefined
          code: `function f(a: string[] | undefined, b: string[] | undefined) { if (!a || !b || a.length !== b.length) {} }`,
          filename: fixtureFile,
        },
      ],
      invalid: [
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b) return; if (!a || !b || a.length !== b.length) {} }`,
          filename: fixtureFile,
          output: null,
          errors: 1,
        },
        {
          // Only one nullable subject (a): upstream still reports, but binary-operator rewrites are
          // suggestion-only starting with typescript-eslint 8.62.1.
          code: `interface Opts { module: number } function f(a: Opts | null, b: Opts): boolean { return !a || a.module !== b.module; }`,
          filename: fixtureFile,
          errors: [
            {
              messageId: 'preferOptionalChain',
              suggestions: [
                {
                  desc: 'Change to an optional chain.',
                  output: `interface Opts { module: number } function f(a: Opts | null, b: Opts): boolean { return a?.module !== b.module; }`,
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it('does not report for each dangerous comparison operator (!=, <, >, <=, >=)', () => {
    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582', rule, {
      valid: [
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b || a.length != b.length) {} }`,
          filename: fixtureFile,
        },
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b || a.length < b.length) {} }`,
          filename: fixtureFile,
        },
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b || a.length > b.length) {} }`,
          filename: fixtureFile,
        },
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b || a.length <= b.length) {} }`,
          filename: fixtureFile,
        },
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (!a || !b || a.length >= b.length) {} }`,
          filename: fixtureFile,
        },
      ],
      invalid: [],
    });
  });

  it('does not report for && chains where both subjects are bare-guarded', () => {
    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582', rule, {
      valid: [
        {
          code: `function f(a: string[] | null, b: string[] | null) { if (a && b && a.length !== b.length) {} }`,
          filename: fixtureFile,
        },
      ],
      invalid: [],
    });
  });

  it('does not report when guarded subjects are member expressions (this.x, ref.current)', () => {
    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582', rule, {
      valid: [
        {
          // this-prefixed nullable fields — common in class / React code
          code: `class C { left: { len: number } | null = null; right: { len: number } | null = null; f(): boolean { return !this.left || !this.right || this.left.len !== this.right.len; } }`,
          filename: fixtureFile,
        },
        {
          // ref.current-style nullable members
          code: `interface Ref<T> { current: T | null } interface Box { value: number } function f(a: Ref<Box>, b: Ref<Box>): boolean { return !a.current || !b.current || a.current.value !== b.current.value; }`,
          filename: fixtureFile,
        },
      ],
      invalid: [],
    });
  });

  it('still reports when one comparison subject is not nullable', () => {
    // b is declared non-nullable so the suppression contract (both-sides-nullable) does not
    // hold; the upstream report must pass through. The recorded output is whatever upstream
    // emits for that chain — its exact shape is upstream's responsibility, not ours.
    const ruleTester = new RuleTester(ruleTesterOptions);
    ruleTester.run('S6582', rule, {
      valid: [],
      invalid: [
        {
          code: `interface Opts { module: number } function f(a: Opts | null, b: Opts) { if (!a || !b || a.module !== b.module) {} }`,
          filename: fixtureFile,
          errors: [
            {
              messageId: 'preferOptionalChain',
              suggestions: [
                {
                  desc: 'Change to an optional chain.',
                  output: `interface Opts { module: number } function f(a: Opts | null, b: Opts) { if (!a || a.module !== b?.module) {} }`,
                },
              ],
            },
          ],
        },
      ],
    });
  });
});

describe('S6582', () => {
  it('does not raise without TypeScript services', () => {
    const ruleTester = new DefaultParserRuleTester();
    ruleTester.run('S6582', rule, {
      valid: [{ code: `foo && foo.a;` }],
      invalid: [],
    });
  });

  it('suppresses reports when optional chaining would change type from T|null to T|undefined', () => {
    const ruleTester = new RuleTester({
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures'),
      },
    });
    ruleTester.run('S6582', rule, {
      valid: [
        {
          // FP: return type 'number | null' excludes undefined — replacing with optional chaining would change type
          code: `function getLen(arr: string[] | null): number | null { return arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
        {
          // FP: variable typed as 'number | null' excludes undefined
          code: `function f(a: number[] | null) { const x: number | null = a && a.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
        {
          // FP: variable typed as 'string | null' excludes undefined
          code: `interface Item { name: string; } function f(item: Item | null) { const x: string | null = item && item.name; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
        {
          // FP: method return type 'ISnapshot | null' excludes undefined — replacing with optional chaining gives 'ISnapshot | undefined', not assignable to 'ISnapshot | null'
          code: `interface ISnapshot { getText(): string; } interface Entry { snapshot: ISnapshot; } class Cache { getEntry(k: string): Entry | null { return null; } getSnapshot(k: string): ISnapshot | null { const e = this.getEntry(k); return e && e.snapshot; } }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
        {
          // FP: object literal field typed 'string | null' — replacing with optional chaining gives 'string | undefined', not assignable to 'string | null'
          code: `interface Entry { version: string; } class Cache { getEntry(k: string): Entry | null { return null; } getInfo(k: string): { version: string | null } { const e = this.getEntry(k); return { version: e && e.version }; } }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
        {
          // FP: desktop/tutorial-assessor.ts pattern — a !== undefined && a.method() in boolean return
          // commit?.parentSHAs.some() returns boolean|undefined, not assignable to boolean return type
          code: `interface Commit { parentSHAs: string[] } function hasMultipleCommits(commit: Commit | undefined): boolean { return commit !== undefined && commit.parentSHAs.some(x => x.length > 0) }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
        {
          // FP: assignment after declaration to an identifier typed as 'string | null' excludes undefined
          code: `interface Item { name: string } function f(item: Item | null) { let value: string | null = null; value = item && item.name; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
        {
          // FP: assignment after declaration to a typed property excludes undefined
          code: `interface Item { name: string } function f(item: Item | null) { const holder: { value: string | null } = { value: null }; holder.value = item && item.name; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
        },
      ],
      invalid: [
        {
          // The original expression can already produce undefined.
          code: `declare function lowercase(s: string): string; declare const el: { nodeName: string; 0?: { nodeName: string } }; function f() { return lowercase(el.nodeName || (el[0] && el[0].nodeName)); }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          output: `declare function lowercase(s: string): string; declare const el: { nodeName: string; 0?: { nodeName: string } }; function f() { return lowercase(el.nodeName || (el[0]?.nodeName)); }`,
          errors: 1,
        },
        {
          // boolean context (if-condition): no contextual type — optional chaining is type-safe
          code: `function f(arr: string[] | null) { if (arr && arr.length) {} }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // negation pattern: ! always returns boolean, so !arr?.length is type-safe even in boolean return context
          code: `function f(arr: string[] | null): boolean { return !arr || !arr.length; }`,
          output: `function f(arr: string[] | null): boolean { return !arr?.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // return type includes undefined — optional chaining preserves assignability
          code: `function f(arr: string[] | null): number | undefined { return arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // comparison pattern: !a || a.prop !== b suggests `a?.prop !== b`, which is always boolean
          // and keeps the report, but upstream no longer auto-applies trailing binary-operator rewrites.
          code: `interface Opts { module: number; } function changesAffect(a: Opts | null, b: Opts): boolean { return !a || a.module !== b.module; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: [
            {
              messageId: 'preferOptionalChain',
              suggestions: [
                {
                  desc: 'Change to an optional chain.',
                  output: `interface Opts { module: number; } function changesAffect(a: Opts | null, b: Opts): boolean { return a?.module !== b.module; }`,
                },
              ],
            },
          ],
        },
        {
          // comparison pattern (&&): a && a.prop === b suggests `a?.prop === b`, which is always
          // boolean. Upstream keeps trailing binary-operator rewrites as suggestions only.
          // Inspired by tsc.js ruling patterns like `node.parent.parent && node.parent.parent.kind === 163`.
          code: `interface Node { kind: number; } function f(node: Node | null): void { if (node && node.kind === 160) {} }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: [
            {
              messageId: 'preferOptionalChain',
              suggestions: [
                {
                  desc: 'Change to an optional chain.',
                  output: `interface Node { kind: number; } function f(node: Node | null): void { if (node?.kind === 160) {} }`,
                },
              ],
            },
          ],
        },
        {
          // loose inequality: a && a.p != null rewrites to a?.p != null, which is always boolean — no undefined leak
          code: `interface Item { p: string } function f(a: Item | null): boolean { return a && a.p != null; }`,
          output: `interface Item { p: string } function f(a: Item | null): boolean { return a?.p != null; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // left operand of ||: (repo && repo.name) || fallback — repo?.name || fallback is type-safe
          // because || absorbs the undefined introduced by optional chaining
          code: `interface Repo { name: string } declare function getBase(p: string): string; class Repository { name: string; constructor(path: string, repo: Repo | null) { this.name = (repo && repo.name) || getBase(path) } }`,
          output: `interface Repo { name: string } declare function getBase(p: string): string; class Repository { name: string; constructor(path: string, repo: Repo | null) { this.name = (repo?.name) || getBase(path) } }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // left operand of ??: (repo && repo.name) ?? fallback — repo?.name ?? fallback is type-safe
          // because ?? absorbs the undefined introduced by optional chaining
          code: `interface Repo { name: string } declare function getBase(p: string): string; function f(repo: Repo | null): string { return (repo && repo.name) ?? getBase('path'); }`,
          output: `interface Repo { name: string } declare function getBase(p: string): string; function f(repo: Repo | null): string { return (repo?.name) ?? getBase('path'); }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // void contextual type: undefined is assignable to void, so arr?.length is safe
          code: `function f(arr: string[] | null) { const fn: () => void = () => arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // return type any accepts undefined — optional chaining preserves assignability
          code: `function f(arr: string[] | null): any { return arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // return type unknown accepts undefined — optional chaining preserves assignability
          code: `function f(arr: string[] | null): unknown { return arr && arr.length; }`,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
      ],
    });
  });
});

describe('S6582 effective strictness', () => {
  for (const profile of ['implicit-strict', 'strict-mode', '.']) {
    it(`uses the same type and runtime checks with ${profile}`, () => {
      const fixtureDir = path.join(import.meta.dirname, 'fixtures', profile);
      const filename = path.join(fixtureDir, 'index.ts');
      const tester = new RuleTester({
        parserOptions: { project: './tsconfig.json', tsconfigRootDir: fixtureDir },
      });
      tester.run('S6582 strictness matrix', rule, {
        valid: [
          {
            code: 'function f(x: { p: number } | null): number | null { return x && x.p; }',
            filename,
          },
          {
            code: "function f(x: string | null): number | '' | null { return x && x.length; }",
            filename,
          },
          {
            code: 'function f(x: { child: { p: number } | null }): number | null { return x && x.child && x.child.p; }',
            filename,
          },
          {
            code: 'function f(x: { p: boolean } | undefined): boolean { return undefined !== x && x.p; }',
            filename,
          },
          {
            code: "function f(x: { p: boolean } | undefined): boolean { return typeof x !== 'undefined' && x.p; }",
            filename,
          },
          {
            code: 'function f(x: { p: number } | undefined): boolean { return x !== undefined && x.p > 0; }',
            filename,
          },
        ],
        invalid: [
          {
            code: "function f(x: string): number | '' { return x && x.length; }",
            filename,
            output: null,
            errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
          },
          {
            code: "function f(x: { toFixed(): string } | null) { return (x && x.toFixed()) || ''; } f(0);",
            filename,
            output: null,
            errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
          },
          {
            code: "type Branded = number & { readonly brand: unique symbol }; function f(x: Branded | null) { return (x && x.toFixed()) ?? ''; }",
            filename,
            output: null,
            errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
          },
          {
            code: "function f(x: number | null): string { return (x && x.toFixed()) || ''; }",
            filename,
            output: null,
            errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
          },
          {
            code: "function f(x: any) { let value: string = ''; value = x && x.p; }",
            output: null,
            filename,
            errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
          },
          {
            code: 'function f(x: { p: number }): number { return x && x.p; }',
            output: null,
            filename,
            errors: [
              {
                messageId: 'preferOptionalChain',
                suggestions: [
                  {
                    desc: 'Change to an optional chain.',
                    output: 'function f(x: { p: number }): number { return x?.p; }',
                  },
                ],
              },
            ],
          },
          {
            code: 'function use(n: number) {} function f(x: { p: number } | null) { use((x && x.p) || 0); }',
            output:
              'function use(n: number) {} function f(x: { p: number } | null) { use((x?.p) || 0); }',
            filename,
            errors: 1,
          },
          {
            code: 'function f(x: { p: number } | null): number { return (x && x.p) || 0; }',
            output: 'function f(x: { p: number } | null): number { return (x?.p) || 0; }',
            filename,
            errors: 1,
          },
          {
            code: "function f(a: string | null, b: string | null) { if ((a !== null && a.includes('x')) || (b !== null && b.includes('x'))) {} }",
            output:
              "function f(a: string | null, b: string | null) { if ((a?.includes('x')) || (b !== null && b.includes('x'))) {} }",
            filename,
            errors: 2,
          },
          {
            code: "function f(cause: { code: string } | null) { if ((typeof cause === 'object' && cause != null && cause.code === 'ERR_LOAD_URL') || false) {} }",
            output:
              "function f(cause: { code: string } | null) { if ((typeof cause === 'object' && cause?.code === 'ERR_LOAD_URL') || false) {} }",
            filename,
            errors: 1,
          },
          {
            code: "function f(x: any) { return (x && x.constructor) || 'fallback'; }",
            output: null,
            filename,
            errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
          },
        ],
      });
    });
  }
  for (const profile of ['implicit-strict-js', 'explicit-strict-js']) {
    it(`uses the same JavaScript checks with ${profile}`, () => {
      const fixtureDir = path.join(import.meta.dirname, 'fixtures', profile);
      const filename = path.join(fixtureDir, 'index.js');
      const tester = new RuleTester({
        parserOptions: { project: './tsconfig.json', tsconfigRootDir: fixtureDir },
      });
      tester.run('S6582 JavaScript strictness matrix', rule, {
        valid: [
          {
            code: '/** @param {{p: number} | null} x @returns {number | null} */ function f(x) { return x && x.p; }',
            filename,
          },
        ],
        invalid: [
          {
            code: '/** @param {{p: number}} x @returns {number} */ function f(x) { return x && x.p; }',
            output: null,
            filename,
            errors: [
              {
                messageId: 'preferOptionalChain',
                suggestions: [
                  {
                    desc: 'Change to an optional chain.',
                    output:
                      '/** @param {{p: number}} x @returns {number} */ function f(x) { return x?.p; }',
                  },
                ],
              },
            ],
          },
        ],
      });
    });
  }
});

describe('S6582 falsy fallback reports', () => {
  const filename = path.join(import.meta.dirname, 'fixtures/strict-mode/index.ts');
  const tester = new RuleTester({
    parserOptions: {
      project: './tsconfig.json',
      tsconfigRootDir: path.join(import.meta.dirname, 'fixtures/strict-mode'),
    },
  });
  tester.run('S6582 falsy fallback reports', rule, {
    valid: [],
    invalid: [
      {
        code: 'function f(x: any) { return x && x.p; }',
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
      {
        code: 'function f(n: number | null) { return (n && n.valueOf()) || 0; }',
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
      {
        code: "function f(s: string | null) { return (s && s.toUpperCase()) || ''; }",
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
      {
        code: 'function use(n: number) {} function f(n: number | null) { use((n && n.valueOf()) || 0); }',
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
    ],
  });
});

describe('S6582 nullish fallback fix safety', () => {
  const filename = path.join(import.meta.dirname, 'fixtures/strict-mode/index.ts');
  const tester = new RuleTester({
    parserOptions: {
      project: './tsconfig.json',
      tsconfigRootDir: path.join(import.meta.dirname, 'fixtures/strict-mode'),
    },
  });
  tester.run('S6582 nullish fallback fix safety', rule, {
    valid: [],
    invalid: [
      {
        code: 'function use(n: number | false) {} function f(x: { p: number } | null) { use((x !== null && x.p) ?? 99); }',
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
      {
        code: 'function use(n: number | false) {} function f(x: { p: number } | undefined) { use((x !== undefined && x.p) ?? 99); }',
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
      {
        code: "function use(n: number | false) {} function f(x: { p: number } | undefined) { use((typeof x !== 'undefined' && x.p) ?? 99); }",
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
      {
        code: 'function use(n: number | false) {} function f(x: { p: number } | null) { use((x && x.p) ?? 99); }',
        filename,
        output: 'function use(n: number | false) {} function f(x: { p: number } | null) { use((x?.p) ?? 99); }',
        errors: 1,
      },
      {
        code: 'function use(n: number | false) {} function f(x: number | null) { use((x && x.valueOf()) ?? 99); }',
        filename,
        output: null,
        errors: [{ messageId: 'preferOptionalChain', suggestions: [] }],
      },
      {
        code: 'function use(n: number | false) {} function f(x: { p: number } | null) { use((x !== null && x.p) || 99); }',
        filename,
        output: 'function use(n: number | false) {} function f(x: { p: number } | null) { use((x?.p) || 99); }',
        errors: 1,
      },
    ],
  });
});
