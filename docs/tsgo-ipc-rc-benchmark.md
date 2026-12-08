# JS-3055 · TypeScript 7.1.1 RC over JavaScript IPC

Measured December 7, 2026.

The RC works with the SonarJS provider in [PR #8219](https://github.com/SonarSource/SonarJS/pull/8219). The provider uses the public synchronous JavaScript client to call Microsoft's Go compiler over stdio. SonarJS and external ESLint rules still run in Node against the existing TypeScript facade. The compiler and all 21 optional platform packages are locked to the official RC with npm integrity hashes. [Microsoft release](https://github.com/microsoft/TypeScript/releases/tag/v7.1-rc)

## Validation

- The unpatched RC scanner returned a token end of zero for `#`, `#-member`, and `# member`. The existing one-character patch still applies. The regression test verified scanner progress and parsed a JSDoc link containing a bare hash.
- The compiler contract and bridge compiled. The compiled bridge suite passed 2,982 tests with one skip and zero failures, including external typed rules with the TS6 runtime blocked, virtual POSIX/Windows/UNC paths, imported overlays, snapshot disposal and recovery after native child exit.
- The bundle included all six configured native platforms. The npm bridge archive was 66,569,513 bytes compressed (63.5 MiB), with SHA-256 `c29da206db1797e9edd2d47c41adf36c766757580086d9e2cdad064721fa4581`. The gRPC smoke test ran from the unpacked archive outside the worktree and verified typed and syntax findings, quick fixes, successive IDE edits and six config/source combinations involving `baseUrl` or project references. The extracted macOS ARM64 binary reported `Version 7.1.1-rc`. This runtime verification covered macOS ARM64.

## Method

- SonarJS RC commit `a1bffd6be4ccaa0e8442320217ff7da576357072`, beta control commit `60254ac757fd175f9c55af39035383fad63f33ec`, both based on PR #8219 at `1b5f3a61108c2d39ae4a8554ef994066eefd0b86`. The beta and RC runners have identical analyzer, rule, and harness sources. The provider package pins and the applicable scanner patch filename differ. Both compare against the explicit TypeScript 6.0.3 provider on the same analyzer code and rule dependencies.
- Apple M2 Pro, 10 CPU cores and 32 GiB RAM, on AC power, macOS 27.2.1 (Darwin 27.2.0), Node 24.16.0 and npm 11.13.0. The corpus was clean at `81a52e2c0180fc6e555b2c3efc44729fb46539d9` with its checked-in dependencies.
- Each pair runs the ordinary ruling analysis in fresh processes with alternating provider order across repetitions. Both providers use the same ruling rules, configuration, source discovery and file filters. The setup timer includes Node/tsx startup and initialization of file stores. Analysis includes program construction and the lazy Go startup. Reporting, ruling snapshot checks and program archive serialization follow the analysis timer. Host file caches remain warm across runs.
- Process tree RSS is the sum of RSS across the worker and its descendants at each sampled instant. The result is the largest sum observed during analysis at 100 ms sampling intervals. This can miss short peaks and may count shared pages in more than one process. The Go child's separate peak is diagnostic.
- Finding comparison includes complete issue records, including messages, primary and secondary locations and quick fixes. Per-run data also includes analyzed files, parse and runtime errors, warnings, config or orphan-group assignments, effective compiler options and IPC request counters. Program records cover project-relative assignments. Generated ruling output remains under the ignored actual-results directory.

## Five-project comparison

Three paired runs per project. Times and peak tree RSS are medians. The startup and setup medians are available in the generated report.

| Project    | Analyzed files | TS6 analysis | RC analysis | RC/TS6 | TS6 tree RSS | RC tree RSS |
| ---------- | -------------: | -----------: | ----------: | -----: | -----------: | ----------: |
| backbone   |             23 |       1.55 s |      2.87 s |  1.85× |      758 MiB |   1,004 MiB |
| underscore |             17 |       1.39 s |      2.21 s |  1.59× |      727 MiB |     935 MiB |
| redux      |            132 |       2.57 s |      3.12 s |  1.21× |      919 MiB |   1,043 MiB |
| ag-grid    |            163 |       6.98 s |     11.16 s |  1.60× |    1,239 MiB |   1,614 MiB |
| rxjs       |            730 |      12.59 s |     21.62 s |  1.72× |    2,126 MiB |   2,938 MiB |

The sum of project medians was **25.08 s for TS6 and 40.98 s for the RC (1.63×)**. The RC's peak tree RSS was 13–38% higher. On RxJS the median was 60,070 IPC requests and 3.03 s of reported round-trip time within 21.62 s of analysis. A performance profile is needed to attribute the remaining gap.

Both providers analyzed the same 1,065 files and selected the same project or orphan group for each recorded file. The RC reproduced all 15,640 full TS6 findings and added nine S4325 findings with assertion-removal fixes, one in ag-grid and eight in RxJS. There were zero file parse errors, runtime errors or project warnings. These results repeated across all three pairs.

One S4325 fix is unsafe on this corpus. Applying only the edit at RxJS `src/operator/concat.ts:176` removes `<any[]>` from the initialization of `args`. Both TS6 and the RC then report TS2322 at the assignment from `args.pop()`: the element type includes `ObservableInput<any>`, which the scheduler variable cannot accept. The original file and a separate overlay applying only the fix on line 182 both type-check without that diagnostic. The same finding and fix were already present in beta. The probe checked diagnostics on the edited file using the recorded compiler options, with the edits overlaid in memory.

The recorded options differed for four projects. In backbone, underscore and redux the RC provider recorded a `configFilePath` for inferred groups. In RxJS the shared compatibility policy represented legacy Node10 resolution with Bundler/Preserve, disabled package exports/imports lookup, and dropped the removed `suppressImplicitAnyIndexErrors` option. These changes left program assignments unchanged on this cohort.

The matched beta rerun produced the same complete finding set as the RC. The TS6 controls also produced the same findings in both worktrees. The beta took 38.02 s versus 24.08 s for its TS6 control (1.58×). The RC took 7.8% longer than beta in absolute terms and its TS6 control took 4.1% longer. Relative to each run's TS6 control, the RC ratio was 3.5% higher. The paired measurements show no improvement from the RC. The size of the measured gap can vary with host conditions and three repetitions.

## Additional ruling projects

One TS6/RC pair each on nine projects extends the correctness comparison to legacy JavaScript, the TypeScript compiler sources, Vitest, React, Vue and Deno. Both providers analyzed the same **7,088 files**, chose the same recorded program assignments, and returned identical parse errors in 94 files with zero file runtime errors. The selected corpus uses the checked-in dependency state, and both providers reported missing inherited configs where those dependencies were absent.

The RC reproduced **159,464 of 159,471** complete TS6 findings. Seven TS6 records were absent and 36 RC records were new in the exact comparison. Matching by project, file, rule and primary start yielded **three missing, 32 added, and four changed** findings. The RC took 1.43× the sum of TS6 analysis times in these single-pair samples. Its peak tree RSS was higher on every project.

- AngularJS and jQuery each lost an S3403 strict-equality finding. In jQuery the check is part of `noConflict` and compares the global jQuery function to the local function. A baseline difference needs rule-level review before it can be classified as a defect.
- Three Vitest S1874 messages rendered the same string union in a different order. Their other finding fields matched.
- An Ant Design S4325 report retained its message and primary location. TS6's edit replaces `data as unknown as DataNode[]` with `data`. The RC's edit removes only the outer assertion, leaving `data as unknown`.

## Recommendation

Keep TypeScript 7.1 RC over JavaScript IPC available as an experimental SonarJS provider. It runs the existing JS rules and works through the packaged bridge. Keep TS6 as the production default. On the repeated cohort the RC increased both analysis time and peak process tree RSS, with no measured throughput improvement over the beta.

Before a rollout, profile Node-side AST and checker adaptation alongside the thousands of IPC requests per project, review the finding and fix differences against representative installed-dependency projects, and measure repeated IDE edits. The synchronous SDK's blocking reads lack per-request timeout and cancellation. A hung compiler can block the worker. The provider recreates snapshots for edits and leaves watch programs and project service unsupported.

## Benchmark data

The committed JSON records per-run timing and memory, compiler versions, errors and complete finding differences. [RC repeated comparison](tsgo-ipc-results/core-rc.json) · [Matched beta rerun](tsgo-ipc-results/core-beta.json) · [Additional RC ruling projects](tsgo-ipc-results/ruling-rc.json)

## Reproduce

Run `npm ci --registry=https://registry.npmjs.org` and `npm run bridge:build:fast` from the RC worktree. Set `corpus` to the canonical checkout of jsts-test-sources at the commit above. Keep other builds and benchmarks idle while measuring.

```sh
corpus="$HOME/projects/jsts-test-sources"
SONARJS_TYPESCRIPT_BACKEND=tsgo-ipc node tools/compiler-comparison/compare.mjs \
  "$corpus" target/js-3055/core-rc 3 backbone underscore redux ag-grid rxjs
```

In the beta control worktree, run the same install and build commands, then run the same comparison with output directory `target/js-3055/core-beta`. The runner writes full per-run JSON, worker logs, a compressed program-selection archive, per-project differences, and a generated summary. To rerender a report, run `node tools/compiler-comparison/report.mjs <summary.json> <report.md>` with the two paths substituted.

Run the broader ruling comparison from the RC worktree.

```sh
SONARJS_TYPESCRIPT_BACKEND=tsgo-ipc node tools/compiler-comparison/compare.mjs \
  "$corpus" target/js-3055/ruling-rc 1 \
  angular.js jquery it-tools fresh oak TypeScript vitest ant-design vuetify
```

The local evidence archive at `target/js-3055/js-3055-evidence.tgz` includes the 78 runs, complete differences, compiler diagnostics probes, package hashes, and validation logs. Extract the run directories and the probe to `target/js-3055` in the RC worktree to repeat the fix check.

```sh
SONARJS_TYPESCRIPT_BACKEND=ts6 node target/js-3055/check-s4325-fixes.mjs src/operator/concat.ts 176
SONARJS_TYPESCRIPT_BACKEND=tsgo-ipc node target/js-3055/check-s4325-fixes.mjs src/operator/concat.ts 176
```
