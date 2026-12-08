# JS-2724 Official TypeScript 7.1.1 RC WASM benchmark

Measured on 8 December 2026. Compared with the earlier WASM provider, the official
provider reduced the sum of project median analysis times by 14.4%.
It took 1.08 times as long as native IPC on the same RC.

## Method

- Windows 11 x64 (10.0.26200), Intel Core Ultra 7 165H, 63.5 GiB RAM, Node 24.22.1.
- Five ruling projects at `81a52e2c0180fc6e555b2c3efc44729fb46539d9`, three fresh-process runs per mode. Four modes ran sequentially in rotated order.
- TS6 6.0.3, native RC IPC and official RC WASM use SonarJS at `1115aeba9c`. Batching was disabled.
- The legacy WASM control uses `49ae590ebb` and its pinned October compiler. It uses the same rule and analyzer sources and the same benchmark worker and program recording as the RC runs.
- Timings include analysis, program construction and lazy compiler setup. They exclude Node startup and result serialization.
- Windows peak RSS covers the Node analyzer and includes WASM memory. It excludes the Go process in native IPC. Use the RSS figures to compare the two WASM implementations.

## Analysis and findings

| Project                | Files |     TS6 |   RC IPC | Legacy WASM | Official RC WASM |
| ---------------------- | ----: | ------: | -------: | ----------: | ---------------: |
| backbone               |    23 |  3.81 s |   5.71 s |      7.60 s |           7.77 s |
| underscore             |    17 |  2.75 s |   4.01 s |      6.91 s |           6.60 s |
| redux                  |   132 |  5.80 s |   8.10 s |     12.07 s |          12.44 s |
| ag-grid                |   163 | 14.82 s |  36.72 s |     48.96 s |          37.76 s |
| rxjs                   |   730 | 30.23 s |  67.61 s |     78.00 s |          66.80 s |
| Sum of project medians | 1,065 | 57.42 s | 122.16 s |    153.55 s |         131.37 s |

Official WASM matched all 15,649 IPC findings, including messages, primary and secondary locations, and fixes, in all runs.
The selected files, file errors and recorded program assignments also matched IPC.
Both WASM providers retained all 15,640 TS6 findings and added 9 findings, as did IPC.
The official WASM workers recorded 0 file results with an analysis error or parse error across the repeated runs.

## Memory and request counts

| Project    | TS6 Node RSS | IPC Node RSS | Legacy WASM Node RSS | Official WASM Node RSS | IPC exchanges | Official WASM calls |
| ---------- | -----------: | -----------: | -------------------: | ---------------------: | ------------: | ------------------: |
| backbone   |      666 MiB |      788 MiB |             1095 MiB |                998 MiB |         6,128 |               6,128 |
| underscore |      634 MiB |      759 MiB |             1052 MiB |                942 MiB |         6,296 |               6,296 |
| redux      |      831 MiB |      747 MiB |             1082 MiB |               1026 MiB |         7,029 |               7,029 |
| ag-grid    |     1125 MiB |     1363 MiB |             1882 MiB |               1375 MiB |        63,149 |              63,149 |
| rxjs       |     2074 MiB |     2834 MiB |             3361 MiB |               2351 MiB |        60,070 |              60,070 |

SDK request counts include both protocol and checker operations. Official WASM
runs in the analyzer process, so its SDK calls do not cross an IPC boundary.
The legacy comparison changes both the compiler revision and the transport.
The matched RC comparison keeps the compiler source revision and SonarJS code fixed.
The RC WASM build and the native binary can still differ in available parallelism and code generation.

## Reproduce

Install dependencies and run `npm run bridge:build:fast` at the
listed commits. Use the pinned corpus and keep other builds and benchmarks idle.
For the legacy control, copy `tools/compiler-comparison/worker.mts` and
`packages/ruling/testProject.ts` from the RC checkpoint to enable the same
program-selection recording. The compiler, rule implementations and project inputs stay at their pinned revisions.

For each project and repetition, run the worker in a fresh process for TS6, IPC,
old WASM and RC WASM. Rotate their order by project index plus repetition index.
Select `ts6`, `tsgo-ipc` or `tsgo-wasm` with
`SONARJS_TYPESCRIPT_BACKEND` and set `SONARJS_TSGO_IPC_BATCH_SOURCE_FILES=0`.

```powershell
node node_modules/tsx/dist/cli.mjs --tsconfig packages/tsconfig.test.json tools/compiler-comparison/worker.mts $project (Join-Path $corpus $project) $output
```

[Per-run Windows measurements](tsgo-wasm-rc-results.json) | [December RC IPC benchmark](tsgo-ipc-rc-benchmark.md) | [Historical October WASM report](tsgo-wasm-comparison.md)
