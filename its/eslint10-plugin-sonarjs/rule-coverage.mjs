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
import { ESLint, Linter } from 'eslint';
import sonarjs from 'eslint-plugin-sonarjs';
import parser from '@typescript-eslint/parser';
import checkRuleCoverage from '../eslint-plugin/coverage.cjs';

const backend = process.argv[2];
checkRuleCoverage({ Linter, parser, sonarjs, backend });

if (backend !== 'classic') {
  await checkNativeRegressions();
}

async function checkNativeRegressions() {
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: {
      files: ['**/*.ts'],
      plugins: { sonarjs },
      languageOptions: {
        parser,
        parserOptions: {
          projectService: { EXPERIMENTAL_backend: backend },
          tsconfigRootDir: import.meta.dirname,
        },
      },
      rules: Object.fromEntries(Object.keys(sonarjs.rules).map(key => [`sonarjs/${key}`, 'error'])),
    },
  });
  const [result] = await eslint.lintFiles(['fixtures/native.ts']);
  assert.deepStrictEqual(
    result.messages.filter(m => m.fatal),
    [],
  );
  assert.deepStrictEqual(
    result.messages.filter(m => m.ruleId === 'sonarjs/deprecation').map(m => m.line),
    [7, 11, 18, 51],
  );
  assert.deepStrictEqual(
    result.messages.filter(m => m.ruleId === 'sonarjs/no-ignored-return').map(m => m.line),
    [25],
  );
  assert.deepStrictEqual(
    result.messages.filter(m => m.ruleId === 'sonarjs/function-return-type').map(m => m.line),
    [27, 39],
  );
}
