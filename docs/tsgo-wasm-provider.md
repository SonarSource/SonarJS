# TSGo WebAssembly provider

The experimental `tsgo-wasm` backend runs the TypeScript 7.1.1 RC compiler in a
WASI reactor in the Node.js analyzer thread. The Microsoft `typescript/wasm`
host provides `instantiateWasmSync` and `WasmTransport`. The transport implements
the request and callback interface of the synchronous API used by the analyzer
and external typed rules.

## Compiler and filesystem

WASM and IPC use the same pinned `typescript-go` SDK (an alias of `typescript`)
and the same provider adapter under `packages/typescript/providers/tsgo/`.
They share AST, checker and diagnostic adaptation, project filesystem callbacks,
snapshots and session lifecycle. Both use the existing scanner correction
applied to the 7.1.1 RC SDK during installation.

The WASM transport routes project files through the existing compiler host,
including virtual overlays. Standard declarations in `bundled:///libs` come
from the reactor's embedded filesystem. The matching declaration files are
also packaged for callers that use the compiler host's on-disk library path.

Closing the compiler session invalidates its live programs. The next analysis
opens a fresh reactor. The synchronous calls run on the analyzer thread for
the duration of each request. Watch programs and project service remain
unavailable in both experimental backends.

## Preparation and validation

The SDK and Microsoft `@typescript/typescript-wasip1-wasm` are pinned to
`7.1.1-rc` in the lockfile. Preparation verifies that both packages come from
Microsoft commit `75280642094620aaa7fa01077be1f456d0178655` by comparing
their `gitHead` values and version. It copies the portable `tsc.wasm`, library
declarations and notices into the bridge assets. It also prepares the host
IPC executable for comparison and conformance checks. The WASM bridge bundle
contains only the WASM compiler assets. Building requires Node.js and npm.

```sh
npm ci
npm run bbf
npm run bridge:bundle
npx tsx tools/check-typescript-bundle.mts
node --import tsx --test packages/shared/tests/tsgo-ipc.test.ts packages/shared/tests/tsgo-wasm.test.ts
```

Set `SONARJS_TYPESCRIPT_BACKEND` to `tsgo-wasm`, `tsgo-ipc` or `ts6` before
loading the compiler facade. The branch defaults to `tsgo-wasm`. The
benchmark records the selected backend's actual `compilerVersion` separately
from the facade's compatibility version.

## Benchmark

Use the same corpus commit, projects, repetitions and Node.js version for
both RC transports. Run one comparison at a time.

```sh
SONARJS_TYPESCRIPT_BACKEND=tsgo-wasm node tools/compiler-comparison/compare.mjs \
  "$corpus" target/ts7-rc/wasm 3 backbone underscore redux ag-grid rxjs
SONARJS_TYPESCRIPT_BACKEND=tsgo-ipc node tools/compiler-comparison/compare.mjs \
  "$corpus" target/ts7-rc/ipc 3 backbone underscore redux ag-grid rxjs
```

The runner's IPC request column counts SDK requests. With WASM these are
in-process transport calls, and the compiler memory is part of Node.js RSS.
The [Windows RC report](tsgo-wasm-rc-benchmark.md) compares official WASM,
native IPC, TS6 and the legacy WASM provider on the same five projects.
The [earlier comparison](tsgo-wasm-comparison.md) measured the unofficial
October build with a worker-based transport.
