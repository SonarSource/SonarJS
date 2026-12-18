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
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import parser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import ts from 'typescript';
import { rule } from './index.js';

const filename = path.join(import.meta.dirname, 'example.ts');

function compile(code: string) {
  const options = { strict: true, target: ts.ScriptTarget.ES2022, types: [] };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile;
  host.readFile = file => (path.normalize(file) === filename ? code : readFile(file));
  const program = ts.createProgram([filename], options, host);
  const source = program.getSourceFile(filename);
  assert.ok(source);
  assert.deepEqual(
    program.getSemanticDiagnostics(source).map(d => d.code),
    [],
  );
  return program;
}

function lint(code: string, program?: ts.Program) {
  return new Linter({ cwd: import.meta.dirname }).verify(
    code,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser, parserOptions: { programs: program && [program] } },
        plugins: { sonarjs: { rules: { S2966: rule } } },
        rules: { 'sonarjs/S2966': 'error' },
      },
    ],
    { filename },
  );
}

describe('S2966', () => {
  it('keeps reports and only suggests optional chains where undefined is handled', () => {
    const code = `
      function size(x?: string): number { return x!.length; }
      function run(fn?: () => number): number { return fn!(); }
      function first(xs?: string[]): string { return xs![0]; }
      function inferred(x?: string) { const n = x!.length; return n.toFixed(); }
      function grouped(x?: string) { return (x!.trim)(); }
      function bare(x?: string) { return x!; }
      function inferredReturn(x?: string) { return x!.length; }
      function unassigned() { let x: string; x!.trim(); }
      function knownNull() { let x: string | null = null; x!.trim(); }
      function narrowed(x?: string) { if (x == null) x!.trim(); }
      function afterReturn(x?: string) { if (x != null) return; x!.trim(); }
      function reassigned(x?: string) { x = undefined; x!.trim(); }
      class C { #n = 0; read(c?: C): number | undefined { return c!.#n; } }
      function optional(x?: string): number | undefined { return x!.length; }
      const read = (xs?: string[]): string | undefined => xs![0];
      function fallback(fn?: () => number) { return fn!() ?? 0; }
      function log(ok: boolean, value?: string) { if (ok) value!.trim(); }
      function method(obj: { run?: () => void }) { obj.run!(); }
    `;
    const messages = lint(code, compile(code));
    assert.equal(messages.length, 18);
    assert.ok(messages.every(message => message.messageId === 'noNonNull'));
    const fixed = messages.reduceRight((text, message) => {
      const fix = message.suggestions?.[0].fix;
      return fix ? text.slice(0, fix.range[0]) + fix.text + text.slice(fix.range[1]) : text;
    }, code);
    compile(fixed);
    assert.equal(
      fixed,
      code
        .replace('undefined { return x!.length', 'undefined { return x?.length')
        .replace('=> xs![0]', '=> xs?.[0]')
        .replace('fn!() ??', 'fn?.() ??')
        .replace('value!.trim()', 'value?.trim()')
        .replace('obj.run!()', 'obj.run?.()'),
    );
  });

  it('reports the assertion without guessing the return type when type information is missing', () => {
    const messages = lint('function size(x?: string): number { return x!.length; }');
    assert.equal(messages.length, 1);
    assert.equal(messages[0].messageId, 'noNonNull');
    assert.equal(messages[0].suggestions, undefined);
  });
});
