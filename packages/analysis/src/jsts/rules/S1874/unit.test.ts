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
import { test } from 'node:test';
import parser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import ts from 'typescript';
import { rule } from './rule.js';

test('S1874 uses symbols and selected signatures without suggestion diagnostics', () => {
  const code = `import unused, { missing } from './unknown';
import * as ns from './unknown';
/** @deprecated */
declare function old(x: number): void;
declare function old(x: string): void;
old(1);
old('ok');
const mixed = old;
/** @deprecated */
declare function obsolete(x: number): void;
/** @deprecated */
declare function obsolete(x: string): void;
const callback = obsolete;
/** @deprecated */
const legacy = 1;
export { legacy as previous };
console.log(legacy);
class Example {
  /** @deprecated */
  method() {}
}
new Example().method();
missing();
/** @deprecated */
function allDeprecated(value: string): string;
/** @deprecated */
function allDeprecated(value: number): number;
function allDeprecated(value: string | number) {
  return value;
}
[1, 2, 3].map(allDeprecated); // All exposed overloads are deprecated.
[1, 2, 3].map(old); // The fallback only reports callbacks when every overload is deprecated.`;
  const filename = path.join(import.meta.dirname, 'test.ts');
  const host = ts.createCompilerHost({});
  const readFile = host.readFile;
  host.readFile = file => (path.normalize(file) === filename ? code : readFile(file));
  const program = ts.createProgram([filename], {}, host);
  const checker = program.getTypeChecker();
  assert.ok(Reflect.deleteProperty(checker, 'getSuggestionDiagnostics'));
  assert.equal('getSuggestionDiagnostics' in program.getTypeChecker(), false);
  const messages = new Linter({ cwd: import.meta.dirname }).verify(
    code,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser, parserOptions: { programs: [program] } },
        plugins: { sonarjs: { rules: { S1874: rule } } },
        rules: { 'sonarjs/S1874': 'error' },
      },
    ],
    { filename },
  );
  // Classic diagnostics include the overload signature in this message.
  assert.equal(messages[0]?.message, "'old' is deprecated.");
  assert.deepEqual(
    messages.map(message => message.line),
    [6, 13, 17, 22, 31],
  );
});
