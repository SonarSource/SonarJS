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
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { default: plugin } = await import('../../.opencode/plugins/sonarjs-pre-push.ts');

async function hookRunsFor(command) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'opencode-pre-push-'));
  try {
    // Fake shared hook: record that it ran
    mkdirSync(path.join(dir, '.agents/hooks'), { recursive: true });
    const script = path.join(dir, '.agents/hooks/pre-push.sh');
    writeFileSync(script, `#!/bin/sh\ntouch '${dir}/ran'\n`);
    chmodSync(script, 0o755);
    let hook;
    await plugin.setup({
      location: { directory: dir },
      tool: { hook: async (_name, callback) => (hook = callback) },
    });
    await hook({ tool: 'bash', input: { command } });
    return existsSync(path.join(dir, 'ran'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('skips commands that do not push', async () => {
  assert.equal(await hookRunsFor('ls -la'), false);
  assert.equal(await hookRunsFor('npm run build'), false);
});

test('runs for push commands', async () => {
  assert.equal(await hookRunsFor('git push'), true);
  assert.equal(await hookRunsFor('cd packages && git push origin HEAD'), true);
  assert.equal(await hookRunsFor('git -C packages push'), true);
});
