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
import { rule } from './index.js';
import { decorate } from './decorator.js';
import { RuleTester } from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { describe, it } from 'node:test';
import path from 'node:path';
import parser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import assert from 'node:assert';
import type { Rule } from 'eslint';
import ts from 'typescript';

const ruleTester = new RuleTester();

describe('S4325', () => {
  it('should not flag assertions narrowing generic function return types', () => {
    assert.doesNotThrow(() => {
      ruleTester.run('S4325 generic return types', rule, {
        valid: [
          {
            // Generic method with type parameter inferred from assertion target
            code: `
              interface ViewRef { destroy(): void; }
              interface EmbeddedViewRef<C> extends ViewRef {
                rootNodes: HTMLElement[];
                context: C;
              }
              class ViewContainerRef {
                private views: ViewRef[] = [];
                get<T extends ViewRef>(index: number): T | null {
                  return (this.views[index] as T) ?? null;
                }
              }
              function measureRange(vcr: ViewContainerRef, start: number, end: number) {
                for (let i = 0; i < end - start; i++) {
                  const view = vcr.get(i + start) as EmbeddedViewRef<unknown> | null;
                  if (view && view.rootNodes.length) {
                    return view.rootNodes[0];
                  }
                }
              }
            `,
          },
          {
            // Generic validate() narrowed to union type alias
            code: `
              interface StandardResult<Output> {
                value?: Output;
                issues?: { message: string }[];
              }
              interface StandardSchema {
                validate<T>(value: unknown): T;
              }
              type ValidationResult<S> = StandardResult<S> | Promise<StandardResult<S>>;
              function createValidator<S>(schema: StandardSchema, getValue: () => unknown) {
                return schema.validate(getValue()) as ValidationResult<S>;
              }
            `,
          },
          {
            // Generic cache lookup narrowed to specific type
            code: `
              class QueryClient {
                private cache = new Map<string, unknown>();
                getQueryData<T>(key: string): T | undefined {
                  return this.cache.get(key) as T | undefined;
                }
              }
              function getUser(client: QueryClient) {
                const user = client.getQueryData('user') as { name: string } | undefined;
                return user;
              }
            `,
          },
          {
            // Generic service registry lookup
            code: `
              const registry = new Map<string, unknown>();
              function getService<T>(name: string): T {
                return registry.get(name) as T;
              }
              const logger = getService('logger') as { log(msg: string): void };
            `,
          },
          {
            // Generic querySelector narrowing to HTMLElement
            code: `
              class Component {
                private eGui: HTMLElement = document.createElement('div');
                queryForHtmlElement(cssSelector: string): HTMLElement {
                  return this.eGui.querySelector(cssSelector) as HTMLElement;
                }
                queryForHtmlInputElement(cssSelector: string): HTMLInputElement {
                  return this.eGui.querySelector(cssSelector) as HTMLInputElement;
                }
              }
            `,
          },
          {
            // Generic function with type parameter in declaration
            code: `
              function parseTokenNode<T extends object>(): T {
                return {} as T;
              }
              type EndOfFileToken = { kind: 'eof' };
              const token = parseTokenNode() as EndOfFileToken;
            `,
          },
          {
            // querySelector()! as HTMLElement — `as` drives generic inference; `!` strips null
            code: `
              function getSubmitButton(form: Element): HTMLElement {
                return form.querySelector('button[type="submit"]')! as HTMLElement;
              }
            `,
          },
          {
            // Same pattern with a more specific DOM element type
            code: `
              function getFirstLink(container: Element): HTMLAnchorElement {
                return container.querySelector('a')! as HTMLAnchorElement;
              }
            `,
          },
        ],
        invalid: [],
      });
    });
  });

  it('should not flag type assertions to any or unknown', () => {
    assert.doesNotThrow(() => {
      ruleTester.run('S4325 any/unknown casts', rule, {
        valid: [
          {
            code: `
              const value: number = 42;
              const asAny = value as any;
            `,
          },
          {
            code: `
              const value: number = 42;
              const asUnknown = value as unknown;
            `,
          },
        ],
        invalid: [],
      });
    });
  });

  it('should still flag truly unnecessary type assertions', () => {
    ruleTester.run('S4325 unnecessary assertions', rule, {
      valid: [],
      invalid: [
        {
          // Type already narrowed by typeof guard
          code: `
            function getName(x?: string | number) {
              if (typeof x === 'string') {
                return x as string;
              }
            }
          `,
          output: `
            function getName(x?: string | number) {
              if (typeof x === 'string') {
                return x;
              }
            }
          `,
          errors: 1,
        },
        {
          // Non-null assertion on a non-nullable parameter
          code: `
            function greet(name: string) {
              console.log(name!);
            }
          `,
          output: `
            function greet(name: string) {
              console.log(name);
            }
          `,
          errors: 1,
        },
        {
          // Casting any to any is truly redundant
          code: `
            function process(chunk: any) {
              let mutator = chunk as any;
            }
          `,
          output: `
            function process(chunk: any) {
              let mutator = chunk;
            }
          `,
          errors: 1,
        },
      ],
    });
  });

  it('should suppress non-null assertion on nullable union with strictNullChecks', () => {
    const strictNullTester = new RuleTester({
      parser,
      parserOptions: {
        project: `./tsconfig.json`,
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures'),
      },
    });
    strictNullTester.run(
      'S4325 suppress contextually unnecessary non-null on nullable union',
      rule,
      {
        valid: [
          {
            // Non-null assertion on a parameter typed as a nullable union is suppressed when
            // the contextual type (return type) also accepts null.
            // Exercises shouldSuppressNonNullAssertion returning true (line 69 return).
            code: `
            function passNullable(x: string | null): string | null {
              return x!;
            }
          `,
            filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          },
          {
            // Non-null assertion on a nullable union with undefined is also suppressed.
            code: `
            function passUndefinable(x: number | undefined): number | undefined {
              return x!;
            }
          `,
            filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          },
        ],
        invalid: [],
      },
    );
  });

  it('keeps required non-null assertions when applying fixes in strict mode', () => {
    const code = `
      function size(ok: boolean) {
        let text = null;
        let suffix = undefined;
        let count;
        if (ok) {
          text = 'abc';
          suffix = 'def';
          count = 2;
        }
        return text!.length + suffix!.length + count!;
      }
      function unwrap<T>(value: T): NonNullable<T> { return value!; }
      function get<T, K extends keyof T>(obj: T, key: K): NonNullable<T[K]> {
        return obj[key]!;
      }
      function guarded<T>(item: T) {
        if (item == null) return;
        const label = 'Item';
        return label! + item!.toString();
      }
      function logData() {
        const data = JSON.parse('{}');
        console.log(data!);
        if (typeof data === 'string') console.log(data!.length);
      }
    `;
    const filename = path.join(import.meta.dirname, 'fixtures/index.ts');
    function compile(text: string) {
      const options = { strict: true, types: [] };
      const host = ts.createCompilerHost(options);
      const readFile = host.readFile;
      host.readFile = file => (path.normalize(file) === filename ? text : readFile(file));
      const program = ts.createProgram([filename], options, host);
      const source = program.getSourceFile(filename);
      assert.ok(source);
      assert.deepStrictEqual(
        program.getSemanticDiagnostics(source).map(d => d.code),
        [],
      );
      return program;
    }
    const program = compile(code);
    const messages = new Linter({ cwd: import.meta.dirname }).verify(
      code,
      [
        {
          files: ['**/*.ts'],
          languageOptions: { parser, parserOptions: { programs: [program] } },
          plugins: { sonarjs: { rules: { S4325: rule } } },
          rules: { 'sonarjs/S4325': 'error' },
        },
      ],
      { filename },
    );
    const fixed = messages.reduceRight((text, { fix }) => {
      assert.ok(fix);
      return text.slice(0, fix.range[0]) + fix.text + text.slice(fix.range[1]);
    }, code);
    compile(fixed);
    assert.strictEqual(
      fixed,
      code.replace('label!', 'label').replace('item!', 'item').replaceAll('data!', 'data'),
    );
  });

  it('uses TypeScript 6 implicit strictNullChecks for non-null assertions', () => {
    const implicitStrictTester = new RuleTester({
      parser,
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures/implicit-strict'),
      },
    });
    const filename = path.join(import.meta.dirname, 'fixtures/implicit-strict/index.ts');
    assert.doesNotThrow(() =>
      implicitStrictTester.run('S4325 implicit strict null checks', rule, {
        valid: [
          {
            code: `function passNullable(x: string | null): string | null { return x!; }`,
            filename,
          },
        ],
        invalid: [
          {
            code: `function redundant(x: string): string { return x!; }`,
            output: `function redundant(x: string): string { return x; }`,
            filename,
            errors: 1,
          },
        ],
      }),
    );
  });

  it('keeps non-strict null assertion reports', () => {
    const nonStrictTester = new RuleTester({
      parser,
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures/no-strict-null-checks'),
      },
    });
    assert.doesNotThrow(() =>
      nonStrictTester.run('S4325 explicit non-strict null checks', rule, {
        valid: [],
        invalid: [
          {
            code: `function redundant(x: string | null): string { return x!; }`,
            output: `function redundant(x: string | null): string { return x; }`,
            filename: path.join(import.meta.dirname, 'fixtures/no-strict-null-checks/index.ts'),
            errors: 1,
          },
        ],
      }),
    );
  });

  it('uses effective strictness when intercepting a non-null assertion report', () => {
    const upstream: Rule.RuleModule = {
      meta: { type: 'suggestion', fixable: 'code', messages: {} },
      create(context) {
        return {
          TSNonNullExpression(node) {
            context.report({ node, message: 'upstream non-null report' });
          },
        };
      },
    };
    const decorated = decorate(upstream);
    const code = `function f(x: string | null): string | null { return x!; }`;
    const implicitRoot = path.join(import.meta.dirname, 'fixtures/implicit-strict');
    assert.doesNotThrow(() => {
      new RuleTester({
        parser,
        parserOptions: { project: './tsconfig.json', tsconfigRootDir: implicitRoot },
      }).run('S4325 implicit strict report interception', decorated, {
        valid: [{ code, filename: path.join(implicitRoot, 'index.ts') }],
        invalid: [],
      });

      const nonStrictRoot = path.join(import.meta.dirname, 'fixtures/no-strict-null-checks');
      new RuleTester({
        parser,
        parserOptions: { project: './tsconfig.json', tsconfigRootDir: nonStrictRoot },
      }).run('S4325 explicit non-strict report interception', decorated, {
        valid: [],
        invalid: [
          {
            code,
            filename: path.join(nonStrictRoot, 'index.ts'),
            errors: [{ message: 'upstream non-null report' }],
          },
        ],
      });
    });
  });

  it('should flag non-null assertions after null guard with strictNullChecks', () => {
    const strictNullTester = new RuleTester({
      parser,
      parserOptions: {
        project: `./tsconfig.json`,
        tsconfigRootDir: path.join(import.meta.dirname, 'fixtures'),
      },
    });
    strictNullTester.run('S4325 non-null after guard with strictNullChecks', rule, {
      valid: [],
      invalid: [
        {
          // Non-null assertion after null guard is unnecessary with strictNullChecks
          code: `
            function convert(str: string | number | null | undefined) {
              if (str == null || str === '') {
                return undefined;
              }
              return isNaN(+str!);
            }
          `,
          output: `
            function convert(str: string | number | null | undefined) {
              if (str == null || str === '') {
                return undefined;
              }
              return isNaN(+str);
            }
          `,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
        {
          // Non-null assertion on a call returning a non-nullable non-union type with strictNullChecks
          // Exercises shouldSuppressNonNullAssertion when resolvedType is not a union
          code: `
            function getId(): number { return 42; }
            const id = getId()!;
          `,
          output: `
            function getId(): number { return 42; }
            const id = getId();
          `,
          filename: path.join(import.meta.dirname, 'fixtures/index.ts'),
          errors: 1,
        },
      ],
    });
    assert.ok(true);
  });

  it('should flag non-generic function call assertions', () => {
    ruleTester.run('S4325 non-generic call assertion', rule, {
      valid: [],
      invalid: [
        {
          // Non-generic function call with assertion to the same return type should still be flagged
          // Exercises isCalleeGeneric returning false for a non-generic function
          code: `
            function parse(): string { return ''; }
            const result = parse() as string;
          `,
          output: `
            function parse(): string { return ''; }
            const result = parse();
          `,
          errors: 1,
        },
      ],
    });
    assert.ok(true);
  });

  it('should pass through report descriptor without a node', () => {
    // Exercises the defensive check at lines 49-50: when the upstream rule reports
    // a descriptor that has no 'node' property, the decorator forwards it as-is.
    const mockUpstream: Rule.RuleModule = {
      meta: { type: 'suggestion', fixable: 'code', messages: {} },
      create(ctx) {
        return {
          Program() {
            // Report without a node property (using loc instead) — tests the !('node' in reportDescriptor) branch
            (ctx as any).report({
              loc: { line: 1, column: 0 },
              message: 'upstream message without node',
            });
          },
        };
      },
    };
    const decorated = decorate(mockUpstream);
    const linter = new Linter();
    const messages = linter.verify('const x = 1;', {
      plugins: { test: { rules: { r: decorated } } },
      rules: { 'test/r': 'error' },
    });
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(messages[0].message, 'upstream message without node');
  });

  it('should pass through report when TypeScript parser services are unavailable', () => {
    // Exercises lines 55-56: when the report descriptor has a node but the parser services
    // lack a TypeScript program (isRequiredParserServices returns false), the decorator
    // forwards the report without attempting type-based suppression.
    const mockUpstream: Rule.RuleModule = {
      meta: { type: 'suggestion', fixable: 'code', messages: {} },
      create(ctx) {
        return {
          Identifier(node) {
            ctx.report({ node, message: 'upstream message with node' });
          },
        };
      },
    };
    const decorated = decorate(mockUpstream);
    // Run with the default ESLint parser (no TypeScript parser services)
    const linter = new Linter();
    const messages = linter.verify('const x = 1;', {
      plugins: { test: { rules: { r: decorated } } },
      rules: { 'test/r': 'error' },
    });
    // 'x' and '1' are identifiers, so two reports are forwarded
    assert.ok(messages.length >= 1);
    assert.strictEqual(messages[0].message, 'upstream message with node');
  });
});
