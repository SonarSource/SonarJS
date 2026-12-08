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
import { readFileSync } from 'node:fs';
import * as sdk from 'typescript-go/sync';
import * as native from 'typescript-go/ast';
import { serverFS } from 'typescript-go/fs';
import { instantiateWasmSync, WasmTransport } from 'typescript-go/wasm';
import metadata from 'typescript-go/package.json' with { type: 'json' };
import configuration from '../../providers.json' with { type: 'json' };
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProvider } from '../tsgo/provider.mjs';
import { createRuntime } from '../tsgo/runtime.mjs';

const descriptor = configuration.providers['tsgo-wasm'];
const packaged = typeof __SONARJS_COMPILER_BUNDLE__ !== 'undefined';
const libraryDirectory = packaged
  ? path.resolve(__dirname, descriptor.libraryDestination)
  : fileURLToPath(new URL('../../' + descriptor.libraries + '/', import.meta.url));
const executable = path.join(libraryDirectory, 'tsc.wasm');

function createWasmAPI({ fs, ...options }) {
  const instance = instantiateWasmSync(new WebAssembly.Module(readFileSync(executable)));
  const transport = new WasmTransport({ ...options, instance });
  return new sdk.API({
    ...options,
    transport,
    fs: Object.fromEntries(
      Object.entries(fs).map(([name, callback]) => [
        name,
        typeof callback === 'function'
          ? (file, ...args) =>
              // The reactor serves its embedded libraries from this namespace.
              file === 'bundled:///libs' || file.startsWith('bundled:///libs/')
                ? serverFS.useOS
                : callback(file, ...args)
          : callback,
      ]),
    ),
  });
}
const runtime = createRuntime(createWasmAPI, serverFS, executable, metadata.version);
export default createProvider({
  sdk,
  native,
  runtime,
  libraryDirectory,
  version: metadata.version,
});
