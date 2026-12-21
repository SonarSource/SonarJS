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
import { describe, it } from 'node:test';
import {
  NoTypeCheckingRuleTester,
  RuleTester,
} from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { rule } from './index.js';

const size = 'function size(x?: string): number { return x!.length; }';
const noSuggestion = { messageId: 'noNonNull', suggestions: [] };

describe('S2966', () => {
  it('only suggests optional chains where undefined is handled', () => {
    const project = path.join(
      import.meta.dirname,
      '../../../../tests/jsts/tools/testers/fixtures/tsconfig.strict.json',
    );
    const tester = new RuleTester({ parserOptions: { project } });
    tester.run('S2966 without a quick fix', rule, {
      valid: [],
      invalid: [
        size,
        `declare function assertMissing(value: unknown): asserts value is undefined;
         function check(value?: string) { assertMissing(value); value!.trim(); }`,
        `declare function assertNull(label: string, value: unknown): asserts value is null;
         function check(value: string | null) { assertNull('text', value); value!.trim(); }`,
        "function widen(x?: string) { return x!.length ?? 'missing'; } widen('abc').toFixed();",
        "function rename(user?: { profile: { name: string } }) { user!.profile.name = 'Ada'; }",
        'function increment(user?: { profile: { count: number } }) { user!.profile.count++; }',
        'class Example { value?: string; run() { if (this.value === undefined) this.value!.trim(); } }',
        'function run(fn?: () => number): number { return fn!(); }',
        'function first(xs?: string[]): string { return xs![0]; }',
        'function inferred(x?: string) { const n = x!.length; return n.toFixed(); }',
        'function grouped(x?: string) { return (x!.trim)(); }',
        'function bare(x?: string) { return x!; }',
        'function inferredReturn(x?: string) { return x!.length; }',
        'function unassigned() { let x: string; x!.trim(); }',
        'function uninitialized() { let x: string | null; x!.trim(); }',
        'function missing() { let x: string | undefined; x!.trim(); }',
        'function knownNull() { let x: string | null = null; x!.trim(); }',
        'function narrowed(x?: string) { if (x == null) x!.trim(); }',
        'function afterReturn(x?: string) { if (x != null) return; x!.trim(); }',
        'function reassigned(x?: string) { x = undefined; x!.trim(); }',
        'function loop(x?: () => void) { while (!x) { x!(); break; } }',
        'function repeat(x?: () => void) { do {} while (x); x!(); }',
        'function iterate(x?: () => void) { for (; !x;) { x!(); break; } }',
        'function branch(x?: string) { switch (x) { case undefined: x!.trim(); } }',
        'function logical(x?: () => number) { x || (x!() ?? 0); }',
        'function conditional(x?: () => number) { return x ? 1 : (x!() ?? 0); }',
        'function alias(x?: string) { const empty = x == null; if (empty) x!.trim(); }',
        'function member(obj: { x?: string }) { if (obj.x == null) obj.x!.trim(); }',
        'function write(obj: { x?: string }) { obj.x = undefined; obj.x!.trim(); }',
        'class C { #n = 0; read(c?: C): number | undefined { return c!.#n; } }',
      ].map(code => ({ code, errors: [noSuggestion] })),
    });
    tester.run('S2966 with a quick fix', rule, {
      valid: [],
      invalid: [
        [
          'class C { value?: string; run() { this.value!.trim(); } }',
          'class C { value?: string; run() { this.value?.trim(); } }',
        ],
        [
          'function optional(x?: string): number | undefined { return x!.length; }',
          'function optional(x?: string): number | undefined { return x?.length; }',
        ],
        [
          'const read = (xs?: string[]): string | undefined => xs![0];',
          'const read = (xs?: string[]): string | undefined => xs?.[0];',
        ],
        [
          'function fallback(fn?: () => number) { return fn!() ?? 0; }',
          'function fallback(fn?: () => number) { return fn?.() ?? 0; }',
        ],
        [
          'function log(ok: boolean, value?: string) { if (ok) value!.trim(); }',
          'function log(ok: boolean, value?: string) { if (ok) value?.trim(); }',
        ],
        [
          'function method(obj: { run?: () => void }) { obj.run!(); }',
          'function method(obj: { run?: () => void }) { obj.run?.(); }',
        ],
        [
          'function read(x?: string) { console.log(x); x!.trim(); }',
          'function read(x?: string) { console.log(x); x?.trim(); }',
        ],
      ].map(([code, output]) => ({
        code,
        errors: [
          { messageId: 'noNonNull', suggestions: [{ messageId: 'suggestOptionalChain', output }] },
        ],
      })),
    });
  });

  it('reports the assertion without a quick fix when type information is missing', () => {
    new NoTypeCheckingRuleTester().run('S2966 without type information', rule, {
      valid: [],
      invalid: [{ code: size, errors: [noSuggestion] }],
    });
  });
});
