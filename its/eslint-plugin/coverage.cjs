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
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rulesDir = path.resolve(__dirname, '../../packages/analysis/src/jsts/rules');

// Keep the versioned installations separate. The caller supplies its own ESLint,
// parser and plugin from the installed tarball.
module.exports = function checkRuleCoverage({ Linter, parser, sonarjs, backend }) {
  const label = `ESLint ${Linter.version} (${backend})`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sonarjs-'));
  try {
    prepareProject(root, sonarjs.rules);
    const linter = new Linter({ cwd: root, configType: 'flat' });
    const ruleIds = Object.keys(sonarjs.rules).map(key => `sonarjs/${key}`);
    assert.ok(ruleIds.length > 0, `${label} exports no rules`);
    const missing = new Set(ruleIds);
    const config = {
      files: ['**/*.{ts,js,tsx,jsx}'],
      plugins: { sonarjs },
      languageOptions: {
        parser,
        parserOptions: {
          tsconfigRootDir: root,
          ...(backend === 'classic'
            ? { project: './tsconfig.json' }
            : { projectService: { EXPERIMENTAL_backend: backend } }),
        },
      },
      linterOptions: { noInlineConfig: true },
      rules: {
        ...Object.fromEntries(ruleIds.map(id => [id, 'error'])),
        'sonarjs/max-lines': ['error', { maximum: 10 }],
        'sonarjs/max-lines-per-function': ['error', { maximum: 5 }],
        'sonarjs/max-switch-cases': ['error', 2],
        'sonarjs/comment-regex': ['error', { regularExpression: 'TODO' }],
      },
    };

    for (const name of fs.readdirSync(root)) {
      if (!/\.[jt]sx?$/.test(name)) {
        continue;
      }
      const filename = path.join(root, name);
      const messages = linter.verify(fs.readFileSync(filename, 'utf8'), [config], { filename });
      for (const message of messages) {
        assert.ok(!message.fatal, `${label} ${name}:${message.line} ${message.message}`);
        missing.delete(message.ruleId);
      }
    }
    assert.equal(
      missing.size,
      0,
      `${label} missing findings for ${[...missing].sort().join(', ')}`,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

function prepareProject(root, rules) {
  fs.cpSync(path.join(__dirname, 'fixtures'), root, { recursive: true });
  // Reuse comment-based examples from shipped rules. A rule without a matching
  // fixture still has to report somewhere in the project.
  for (const rule of Object.values(rules)) {
    const id = rule.meta?.docs?.url?.match(/S\d+/)?.[0];
    if (!id || !fs.existsSync(path.join(rulesDir, id))) {
      continue;
    }
    for (const name of fs.readdirSync(path.join(rulesDir, id))) {
      if (/^cb\.fixture\.[jt]sx?$/.test(name)) {
        // TypeScript ignores a JS file when a TS file shares its basename.
        const extension = path.extname(name);
        fs.copyFileSync(
          path.join(rulesDir, id, name),
          path.join(root, `${id}-${extension.slice(1)}${extension}`),
        );
      }
    }
  }
}
