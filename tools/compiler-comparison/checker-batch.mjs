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
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SyntaxKind } from 'typescript-go/ast';
import { API, TypeFormatFlags } from 'typescript-go/sync';
import metadata from 'typescript-go/package.json' with { type: 'json' };

const [projectArg, repetitionsArg = '3'] = process.argv.slice(2);
const repetitions = Number(repetitionsArg);
assert.ok(
  projectArg && /^[1-9]\d*$/.test(repetitionsArg) && repetitions <= 10,
  'Usage: node tools/compiler-comparison/checker-batch.mjs <ag-grid-directory> [repetitions, 1-10]',
);
assert.equal(metadata.version, '7.1.1-rc');

const projectDir = path.resolve(projectArg).split(path.sep).join('/');
const config = projectDir + '/tsconfig.json';
const executable = fileURLToPath(
  new URL(
    `../../target/tsgo-ipc/native/tsc-${process.platform}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`,
    import.meta.url,
  ),
);
const files = [
  'src/ts/columnController/columnController.ts',
  'src/ts/filter/filterManager.ts',
  'src/ts/gridOptionsWrapper.ts',
  'src/ts/gridPanel/gridPanel.ts',
  'src/ts/rendering/rowRenderer.ts',
  'src/ts/selectionController.ts',
];
const kinds = new Set([
  SyntaxKind.BinaryExpression,
  SyntaxKind.CallExpression,
  SyntaxKind.ElementAccessExpression,
  SyntaxKind.PropertyAccessExpression,
]);
const perFile = 64;
const batchSize = 32;
const sha256 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function run(mode) {
  const api = new API({ cwd: projectDir, tsserverPath: executable, collectTiming: true });
  let snapshot;
  try {
    snapshot = api.createSnapshot({ openProjects: [config], ensurePrograms: true });
    const project = snapshot.getConfiguredProject(config);
    assert.ok(project, 'ag-grid config must open as a configured project');
    const { checker, program } = project;
    const sites = files.flatMap(file => {
      const source = program.getSourceFile(projectDir + '/' + file);
      assert.ok(source, `Source file missing from program: ${file}`);
      const candidates = [];
      function visit(node) {
        if (kinds.has(node.kind)) candidates.push(node);
        node.forEachChild(visit);
      }
      visit(source);
      assert.ok(
        candidates.length >= perFile,
        `Too few query sites in ${file}: ${candidates.length}`,
      );
      return Array.from({ length: perFile }, (_, index) => {
        const node = candidates[Math.floor((index * candidates.length) / perFile)];
        return { node, site: [file, node.getStart(source), node.end, SyntaxKind[node.kind]] };
      });
    });
    const nodes = sites.map(({ node }) => node);
    const siteKeys = sites.map(({ site }) => site);
    assert.equal(new Set(siteKeys.map(site => JSON.stringify(site))).size, sites.length);

    api.resetTimingInfo();
    const start = performance.now();
    const types = [];
    if (mode === 'batch') {
      for (let index = 0; index < nodes.length; index += batchSize) {
        const requests = nodes
          .slice(index, index + batchSize)
          .map(node => checker.getTypeAtLocation.gen(node));
        types.push(...api.batch(...requests));
      }
    } else {
      for (const node of nodes) types.push(checker.getTypeAtLocation(node));
    }
    const elapsedMs = performance.now() - start;
    const { totals, recentRequests } = api.getTimingInfo();
    assert.equal(types.length, siteKeys.length);
    const lastMethod = mode === 'batch' ? 'batchRequests' : 'getTypeAtLocation';
    assert.equal(recentRequests.at(-1)?.method, lastMethod);
    const answers = types.map(type => [
      type.flags,
      type.isErrorType(),
      checker.typeToString(type, undefined, TypeFormatFlags.NoTruncation),
    ]);
    return { siteKeys, answers, metrics: { elapsedMs, ...totals } };
  } finally {
    try {
      snapshot?.dispose();
    } finally {
      api.close();
    }
  }
}

const rounds = [];
let siteHash;
let answerHash;
for (let round = 0; round < repetitions; round++) {
  const order = round % 2 === 0 ? ['single', 'batch'] : ['batch', 'single'];
  const { single, batch } = Object.fromEntries(order.map(mode => [mode, run(mode)]));
  assert.deepEqual(batch.siteKeys, single.siteKeys);
  assert.deepEqual(batch.answers, single.answers);
  assert.equal(single.metrics.requestCount, single.siteKeys.length);
  assert.ok(batch.metrics.requestCount < single.metrics.requestCount);
  siteHash ??= sha256(single.siteKeys);
  answerHash ??= sha256(single.answers);
  assert.equal(sha256(single.siteKeys), siteHash);
  assert.equal(sha256(single.answers), answerHash);
  rounds.push({ order, single: single.metrics, batch: batch.metrics });
}
console.log(
  JSON.stringify(
    {
      projectDir,
      version: metadata.version,
      files,
      perFile,
      queriesPerMode: files.length * perFile,
      batchSize,
      siteHash,
      answerHash,
      rounds,
    },
    null,
    2,
  ),
);
