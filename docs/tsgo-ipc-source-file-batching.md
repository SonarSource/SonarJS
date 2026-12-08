# JS-3055 Source-file batching with TypeScript 7.1.1 RC

Measured on 8 December 2026. The official `API.batch` reduced exchange counts when
SonarJS requested all the source files in a configured program. The five-project
run did not establish a repeatable end-to-end speedup. Batching stays opt-in.

## Method

- Windows 11 x64 (10.0.26200), Intel Core Ultra 7 165H, 63.5 GiB RAM, Node 24.22.1.
- SonarJS at `69bab44f1271e99bbb306676977e9a88ba32a785`; TS6 6.0.3 and Microsoft
  TypeScript 7.1.1 RC. Ruling corpus `81a52e2c0180fc6e555b2c3efc44729fb46539d9`.
- Five ruling projects, 1,065 files and three fresh-process runs per mode.
  The three modes ran sequentially in rotated order. The first Backbone TS6
  run may have overlapped the end of a WASM conformance test. The other runs
  have no known overlap with the experiment's builds or tests.
- Times cover analysis, including program construction and lazy compiler startup.
  The Windows worker records peak RSS for Node only. The IPC child is excluded.
- Complete finding equality includes messages, primary and secondary locations,
  and fixes. We also compared selected files, file errors and program assignments.

## Results

| Project                | Files | TS6 median | RC IPC median | RC batched median | Ordinary exchanges | Batched exchanges | Batch calls |
| ---------------------- | ----: | ---------: | ------------: | ----------------: | -----------------: | ----------------: | ----------: |
| Backbone               |    23 |     3.10 s |        6.48 s |            6.83 s |              6,128 |             6,128 |           0 |
| Underscore             |    17 |     3.21 s |        4.54 s |            4.50 s |              6,296 |             6,296 |           0 |
| Redux                  |   132 |     4.88 s |        6.96 s |            7.10 s |              7,029 |             7,029 |           0 |
| ag-grid                |   163 |    15.81 s |       29.03 s |           25.82 s |             63,149 |            62,953 |          14 |
| RxJS                   |   730 |    28.21 s |       51.99 s |           53.25 s |             60,070 |            59,544 |          36 |
| Sum of project medians | 1,065 |    55.21 s |       99.00 s |           97.51 s |            142,672 |           141,950 |          50 |

All three batched runs per project exactly matched ordinary IPC findings, file
sets, file errors and program assignments. Both modes matched all 15,640 TS6
findings and added nine findings. This matches the finding counts in the
[7 December RC report](tsgo-ipc-rc-benchmark.md).

ag-grid and RxJS saved 196 and 526 exchanges per run (0.31% and 0.88%). The
SDK recorded the same number of source files fetched in each mode. Response
payload increased by 5.44 MB on ag-grid and 11.32 MB on RxJS. The SDK sends
individual source-file responses as binary. Its generator batch path reads the
source-file response from the JSON batch exchange.

ag-grid was faster in two of three pairs. RxJS was faster in one of three. The
1.5% difference in the sum of medians falls within the observed variation.
Three projects made no batch calls and still varied in time. This experiment
batches source-file materialization in `Program.getSourceFiles()`. The typed
rule calls to the checker remain unchanged. These results cover this call site
and leave independent semantic-query batching unmeasured.

## Reproduce

Build with `npm ci` and `npm run bridge:build:fast`. Use the same ruling corpus
revision, Node version and projects. The existing runner compares each candidate
with TS6. Run the two modes on the same idle machine and use different outputs.

```powershell
$env:SONARJS_TYPESCRIPT_BACKEND = 'tsgo-ipc'
$env:SONARJS_TSGO_IPC_BATCH_SOURCE_FILES = '0'
node tools/compiler-comparison/compare.mjs $corpus target/ipc-ordinary 3 backbone underscore redux ag-grid rxjs
$env:SONARJS_TSGO_IPC_BATCH_SOURCE_FILES = '1'
node tools/compiler-comparison/compare.mjs $corpus target/ipc-batched 3 backbone underscore redux ag-grid rxjs
```

The focused IPC test exercises a real wire batch, reduces four exchanges to
two for three virtual source files, and checks exact typed-rule findings and
node identity. [Per-run Windows measurements](tsgo-ipc-results/source-file-batching-windows.json)

## Checker-only comparison

A separate SDK test requested the types of the same 384 expressions across six
ag-grid files. Each mode used a fresh native RC process and prepared its source
nodes before timing. The timed work queried types. The check of type flags,
error state and rendered answers ran after timing.

| Mode                                         | Exchanges | Median of three runs |
| -------------------------------------------- | --------: | -------------------: |
| Individual `getTypeAtLocation`               |       384 |              59.3 ms |
| `API.batch` with 32 `.gen()` calls per group |        12 |              19.8 ms |

All 384 type answers matched in every pair. The batch mode was faster in all
three pairs. The median query phase took one third as long. This measures a
fixed list of independent queries. The existing synchronous ESLint rules do
not submit that list, so the result does not predict an analyzer speedup.

```powershell
node tools/compiler-comparison/checker-batch.mjs (Join-Path $corpus 'ag-grid') 3
```

[Checker query samples](tsgo-ipc-results/checker-batching-windows.json)
