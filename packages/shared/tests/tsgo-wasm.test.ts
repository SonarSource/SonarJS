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
import { execFileSync } from 'node:child_process';
import { it } from 'node:test';

it('WASM analyzes in process and restarts its reactor after closing', () => {
  execFileSync(
    process.execPath,
    [
      '--input-type=commonjs',
      '-e',
      String.raw`
    const assert = require('node:assert/strict');
    const Module = require('node:module');
    const processes = require('node:child_process');
    for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'])
      processes[name] = () => { throw new Error('WASM must not spawn a compiler child'); };
    const workers = require('node:worker_threads');
    workers.Worker = function() { throw new Error('WASM must not start a worker'); };
    Module.syncBuiltinESMExports();
    const load = Module._load;
    Module._load = function(name, ...args) {
      if (name === 'typescript-classic' || name.startsWith('typescript-classic/'))
        throw new Error('WASM must not load the TS6 runtime');
      return load.call(this, name, ...args);
    };
    const ts = require('typescript'), lifecycle = require('typescript/lifecycle');
    assert.equal(lifecycle.metadata.compilerVersion, '7.1.1-rc');
    const text = 'export const value = "' + 'x'.repeat(2 * 1024 * 1024) + '";';
    const file = ts.createSourceFile('/virtual/large.ts', text, ts.ScriptTarget.Latest, true);
    assert.equal(file.text, text);
    assert.equal(file.statements[0].declarationList.declarations[0].initializer.text.length, 2 * 1024 * 1024);
    const name = '/virtual/check.ts', source = 'export const value = Promise.resolve(1);';
    const options = { target: ts.ScriptTarget.ESNext };
    const host = ts.createCompilerHost(options);
    host.getSourceFileText = file => file === name ? source : undefined;
    const program = ts.createProgram({ rootNames: [name], options, host });
    const value = program.getSourceFile(name).statements[0].declarationList.declarations[0];
    const checker = program.getTypeChecker();
    assert.equal(checker.typeToString(checker.getTypeAtLocation(value)), 'Promise<number>');
    assert.equal(program.getSemanticDiagnostics().length, 0);
    lifecycle.close();
    assert.throws(() => program.getSourceFile(name), /TSGo session was closed/);
    assert.equal(ts.createSourceFile('/virtual/restart.ts', 'const x = 1;', ts.ScriptTarget.Latest).statements.length, 1);
    lifecycle.close();
  `,
    ],
    {
      env: {
        ...process.env,
        SONARJS_TYPESCRIPT_BACKEND: 'tsgo-wasm',
      },
      timeout: 30_000,
      stdio: 'pipe',
    },
  );
});
