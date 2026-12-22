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
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const spawn = require('cross-spawn');

const fixturesDir = 'fixtures';

function verifyErrors(output) {
  console.log(output);
  const errorLines = output.split('\n').filter(line => line.includes('error'));
  assert(errorLines.length >= 8);
  assert(
    errorLines.some(line => line.includes('sonarjs/cognitive-complexity')),
    `Expected a sonarjs/cognitive-complexity issue in output:\n${output}`,
  );
}

test('should work with CommonJS config', async t => {
  const result = spawn.sync(
    'npx',
    ['eslint', '-c', 'eslint.config.cjs', path.join(fixturesDir, 'file.js')],
    {
      cwd: __dirname,
      encoding: 'utf-8',
    },
  );
  verifyErrors(result.stdout);
});

test('should work with ECMAScript modules config', async t => {
  const result = spawn.sync(
    'npx',
    ['eslint', '-c', 'eslint.config.mjs', path.join(fixturesDir, 'file.js')],
    {
      cwd: __dirname,
      encoding: 'utf-8',
    },
  );
  verifyErrors(result.stdout);
});

test('should work with TSESLint config', async t => {
  const result = spawn.sync(
    'npx',
    ['eslint', '-c', 'tseslint.config.mjs', path.join(fixturesDir, 'file.ts')],
    {
      cwd: __dirname,
      encoding: 'utf-8',
    },
  );
  verifyErrors(result.stdout);
});

test('should not crash on Svelte use: directives (JS-1429)', async t => {
  // Regression test: S4030 crashed with TypeError when linting a Svelte file
  // containing a use: action directive parsed by svelte-eslint-parser.
  const result = spawn.sync(
    'npx',
    ['eslint', '-c', 'svelte.config.mjs', path.join(fixturesDir, 'file.svelte')],
    {
      cwd: __dirname,
      encoding: 'utf-8',
    },
  );
  assert(!result.stderr.includes('TypeError'), `ESLint crashed:\n${result.stderr}`);
  assert.notStrictEqual(result.status, 2, `ESLint exited with fatal error:\n${result.stderr}`);
});

for (const backend of require('./backends.cjs')) {
  test(`every exported rule reports with the ${backend} backend`, () => {
    // typescript-eslint only allows one native backend per process.
    const result = spawn.sync(process.execPath, ['rule-coverage.mjs', backend], {
      cwd: __dirname,
      encoding: 'utf-8',
    });
    assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  });
}
