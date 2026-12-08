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
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import sdk from 'typescript-go/package.json' with { type: 'json' };
import wasm from '@typescript/typescript-wasip1-wasm/package.json' with { type: 'json' };
import libFiles from '@typescript/typescript-wasip1-wasm/lib/libFiles.json' with { type: 'json' };
import configuration from '../packages/typescript/providers.json' with { type: 'json' };
import { prepareNativeAssets } from './prepare-tsgo-provider.mjs';

if (wasm.version !== sdk.version || !sdk.gitHead || wasm.gitHead !== sdk.gitHead) {
  throw new Error('TSGo WASM and JavaScript SDK must be built from the same source commit');
}
// Prepare the IPC reference provider for same-host comparisons and conformance tests.
prepareNativeAssets();

const require = createRequire(import.meta.url);
const binary = require.resolve('@typescript/typescript-wasip1-wasm/lib/tsc.wasm');
const packageRoot = path.dirname(
  require.resolve('@typescript/typescript-wasip1-wasm/package.json'),
);
const assets = path.resolve('packages/typescript', configuration.providers['tsgo-wasm'].libraries);
fs.mkdirSync(assets, { recursive: true });
fs.copyFileSync(binary, path.join(assets, 'tsc.wasm'));
for (const name of libFiles)
  fs.copyFileSync(path.join(packageRoot, 'lib', name), path.join(assets, name));
for (const name of ['LICENSE', 'NOTICE.txt'])
  fs.copyFileSync(path.join(packageRoot, name), path.join(assets, name));
fs.writeFileSync(
  path.join(assets, 'version.json'),
  JSON.stringify({ version: sdk.version, sourceCommit: sdk.gitHead }, null, 2) + '\n',
);
