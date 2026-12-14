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
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
