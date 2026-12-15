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
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('pre-push.sh', import.meta.url));

function runHook(command) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pre-push-'));
  try {
    // Fake mise: record the call, and fail like a missing jq
    const calls = path.join(dir, 'calls');
    writeFileSync(
      path.join(dir, 'mise'),
      `#!/usr/bin/env bash\necho "auto_install=$MISE_EXEC_AUTO_INSTALL args=$*" >> "${calls}"\nexit 1\n`,
    );
    chmodSync(path.join(dir, 'mise'), 0o755);
    const result = spawnSync('bash', [hook], {
      input: JSON.stringify({ tool_input: { command } }),
      env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
      encoding: 'utf8',
    });
    return { status: result.status, calls: readFileSync(calls, 'utf8').trim().split('\n') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('reads the command without auto-install or mise hooks', () => {
  const { status, calls } = runHook('ls');
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    'auto_install=false args=--no-hooks exec jq -- jq -r .tool_input.command // empty',
  ]);
});

test('lets a push continue when jq is not installed', () => {
  const { status, calls } = runHook('git push');
  assert.equal(status, 0);
  assert.equal(calls.length, 1);
});

function runInRepo(miseExit, pushes = 1) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pre-push-'));
  try {
    // Fake mise: record the call, read "git push", and end the task runs with the given exit code
    const calls = path.join(dir, 'calls');
    writeFileSync(
      path.join(dir, 'mise'),
      `#!/usr/bin/env bash
echo "$*" >> "${calls}"
[[ "$*" == *"exec jq"* ]] && echo "git push"
[[ "$*" == "run -q -c"* && ${miseExit} -ne 0 ]] && { echo "[lint:bridge] error in rule.ts"; echo "[lint:bridge] ERROR task failed"; exit ${miseExit}; }
exit 0
`,
    );
    chmodSync(path.join(dir, 'mise'), 0o755);

    // Repository with one changed rule
    const repo = path.join(dir, 'repo');
    const rule = path.join(repo, 'packages/analysis/src/jsts/rules/S1234');
    mkdirSync(rule, { recursive: true });
    mkdirSync(path.join(repo, 'node_modules'));
    const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'base');
    git('update-ref', 'refs/remotes/origin/master', 'HEAD');
    for (const file of ['rule.ts', 'unit.test.ts', 'cb.test.ts']) {
      writeFileSync(path.join(rule, file), '');
    }

    const statuses = [];
    for (let i = 0; i < pushes; i++) {
      if (i === 2) writeFileSync(path.join(rule, 'rule.ts'), 'changed');
      statuses.push(
        spawnSync('bash', [hook], {
          cwd: repo,
          input: '{}',
          env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
          encoding: 'utf8',
        }).status,
      );
    }
    const runs = readFileSync(calls, 'utf8')
      .trim()
      .split('\n')
      .filter(call => call.startsWith('run -q -c'));
    return { statuses, runs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('runs the tests of the changed rules after the other tasks', () => {
  const { statuses, runs } = runInRepo(0);
  assert.deepEqual(statuses, [0]);
  assert.deepEqual(runs, [
    'run -q -c --output prefix lint:bridge',
    'run -q -c --output prefix test:bridge:files packages/analysis/src/jsts/rules/S1234/cb.test.ts packages/analysis/src/jsts/rules/S1234/unit.test.ts',
  ]);
});

test('blocks the same findings on unchanged code only once', () => {
  const { statuses } = runInRepo(1, 3);
  assert.deepEqual(statuses, [2, 0, 2]);
});
