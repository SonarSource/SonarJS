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

test('every exported rule reports with classic TypeScript', () => {
  const checkRuleCoverage = require('../eslint-plugin/coverage.cjs');
  checkRuleCoverage({
    Linter: require('eslint').Linter,
    parser: require('@typescript-eslint/parser'),
    sonarjs: require('eslint-plugin-sonarjs'),
    backend: 'classic',
  });
});
