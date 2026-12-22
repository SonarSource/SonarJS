---
title: 'SonarJS Build'
description: 'How to build SonarJS locally, the Node.js compatibility rules and the RSPEC rule data workflow.'
---

# SonarJS Build

For the GitHub Actions pipeline, cache design, artifacts, job graph, and external CI integrations, see [CI.md](CI.md).

## Default workflow

Run `mise install` first on a fresh checkout. It installs the tools of [`mise.toml`](../mise.toml) and the npm packages. Run `mise run deps` again after any `package.json` or lockfile change. Run `mise run doctor` to check the setup.

Use `mvn install` for normal development after Node dependencies are installed.
This reuses the tracked rule metadata already present in the checkout unless an explicit RSPEC refresh is requested.

Avoid `mvn clean` while iterating. The fast Java-only loop reuses previously generated artifacts,
and `clean` deletes them. Only use `mvn clean install` when you explicitly want to rebuild generated
assets from scratch. If that clean rebuild should also pick up the latest RSPEC data, run
`npm run rspec:refresh` first.

## Node.js compatibility

The root [`package.json`](../package.json) field `engines.node` defines the Node.js versions
that SonarJS supports for analysis. Use one `^major.minor.patch` range per supported major,
in ascending order, separated by `||` (one space on each side; the sync script and CI split on
this exact string). The bridge uses the first entry as its overall minimum. GitHub Actions uses
each entry as a version to install.

### Generated metadata

Maven runs [`tools/sync-nodejs-versions.mjs`](../tools/sync-nodejs-versions.mjs) for the bridge and
plugin modules. The script generates two files from `engines.node`.

| Module                                 | Generated resource under `src/main/resources`              | Property                                                                                                                                   |
| -------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `sonar-plugin/bridge`                  | `org/sonar/plugins/javascript/bridge/node-info.properties` | `node.supported.versions` lists the minimum version of each supported major, in range order and separated by commas.                       |
| `sonar-plugin/sonar-javascript-plugin` | `node-info.properties`                                     | `node.min.version` gives the lowest version in the full range. Maven copies this value to `NodeJs-Min-Version` in the plugin JAR manifest. |

For example, `^22.12.0 || ^24.0.0 || ^26.0.0` produces `node.supported.versions=22.12.0,24.0.0,26.0.0`
and `node.min.version=22.12.0`.

### Checks in the scanner and SonarQube for IDE

1. **Before the IDE loads the analyzer**, SonarLint Core reads `NodeJs-Min-Version` from
   `META-INF/MANIFEST.MF` in the analyzer JAR. It checks the version of the Node.js executable
   selected by the client or detected on the host. If Node.js is missing or below the manifest
   minimum, Core skips loading SonarJS. This check uses one minimum across all majors.
   [Manifest reader](https://github.com/SonarSource/sonarlint-core/blob/master/backend/plugin-commons/src/main/java/org/sonarsource/sonarlint/core/plugin/commons/loading/SonarPluginManifest.java) ·
   [Requirements checker](https://github.com/SonarSource/sonarlint-core/blob/master/backend/plugin-commons/src/main/java/org/sonarsource/sonarlint/core/plugin/commons/loading/SonarPluginRequirementsChecker.java)
2. **When the scanner or IDE starts the bridge**, SonarJS reads the packaged
   `org/sonar/plugins/javascript/bridge/node-info.properties`. The launcher rejects a Node.js
   executable below the first listed version. Once the bridge starts, SonarJS warns if the actual
   major is absent from the list or if its version is below the minimum for that major. For example,
   with the range above, Node.js `23.0.0` passes both overall minimum checks and triggers the bridge
   warning if the bridge starts.
   [Bridge launcher](../sonar-plugin/bridge/src/main/java/org/sonar/plugins/javascript/bridge/BridgeServerImpl.java) ·
   [Support check](../sonar-plugin/bridge/src/main/java/org/sonar/plugins/javascript/bridge/NodeDeprecationWarning.java)

SonarLint Core passes the selected executable to SonarJS through `sonar.nodejs.executable`. The IDE
uses the compatibility metadata in the SonarJS JAR it loads. An explicit Node.js executable
does not change how SonarJS selects the bridge.

For ZIP installations, the scanner or SonarLint Core downloads and extracts `bridge.tar.gz`
on demand. SonarJS starts the bridge from the returned directory. The cache belongs to the host.
Analysis files and custom rules stay outside it. IDE clients can stop passing
`sonar.js.internal.bundlePath` when they use the ZIP with this resource.

For older IDEs without resource support, install the JAR and the extracted bridge from the
same build. The standalone parser and light SQAA extract the bridge from the JAR.

[Analysis settings](https://github.com/SonarSource/sonarlint-core/blob/master/backend/analysis-engine/src/main/java/org/sonarsource/sonarlint/core/analysis/api/AnalysisSchedulerConfiguration.java) ·
[VS Code test procedure](vscode-sonarlint-master-build.md)

### Changing the supported versions

1. Edit `engines.node` and refresh the root lockfile. Maven regenerates both properties files.
   Build without `-Dskip-nodejs` so the JAR contains the updated resource and manifest entry.
2. Check the built JAR for the ordered `node.supported.versions` list and the overall
   `NodeJs-Min-Version`. When the lowest supported major or its minimum changes, both the bridge
   startup check and the IDE loading check change. When only a higher major changes, the bridge
   warning can change while the manifest minimum stays the same.
3. Check that GitHub Actions creates one Ubuntu QA job per supported minimum in each matrix.
   The `setup` job derives the matrix directly from `engines.node`.
   [Node.js QA coverage](CI.md#nodejs-qa-coverage)
4. In SonarQube for IDE, test the updated analyzer with a supported Node.js version and confirm
   that analysis runs. If the overall minimum changed, also check that the IDE skips SonarJS
   when you select a Node.js version just below that minimum.

## Common commands

Full reactor build using the tracked local rule JSON:

```bash
mvn install
```

Full reactor build without tests using the tracked local rule JSON:

```bash
mvn install -DskipTests
```

Generate and attach the analyzer CycloneDX SBOM:

```bash
mvn -Psbom -pl sonar-plugin/sonar-javascript-plugin -am package
```

The `sbom` profile is intentionally opt-in for local builds. CI enables it on the Linux deploy and
Windows verification builds. It generates the Maven and npm BOMs, hierarchically merges them,
validates the result, and verifies that every npm package included by esbuild is represented.
The bridge uses generated protobuf codecs and bundles the minimal protobuf.js runtime. The bundle
excludes the dynamic schema loader used by gRPC's optional Channelz and ORCA services, which the
bridge does not use. The build checks the esbuild metafile to catch reintroduction of the loader.

The pinned CycloneDX CLI is stored under `${XDG_CACHE_HOME:-$HOME/.cache}/cyclonedx-cli` after its
SHA-256 checksum is verified. Set `CYCLONEDX_CLI_CACHE_DIR` to override that location.

Clean rebuild using the tracked local rule JSON:

```bash
mvn clean install
```

Refresh RSPEC first, then run a full Maven build:

```bash
npm run rspec:refresh
mvn install
```

Refresh RSPEC first, then run a Maven build without tests:

```bash
npm run rspec:refresh
mvn install -DskipTests
```

Fast Java-only targeted test:

```bash
mvn -pl sonar-plugin/sonar-javascript-plugin -am -Dskip-nodejs -Dskip-java-generation "-Dtest=WebSensorTest" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

Fast Java-only compile loop:

```bash
mvn -pl sonar-plugin/sonar-javascript-plugin -am -Dskip-nodejs -Dskip-java-generation test-compile
```

Bridge-only Node build:

```bash
npm run bridge:build:fast
```

This command also assumes `npm ci` was already run in the checkout.

Build the ESLint plugin tarball:

```bash
npm run eslint-plugin:build
```

This command also assumes `npm ci` was already run in the checkout.

Run `mise run test:eslint-plugin` after building the tarball. The integration tests require
at least one finding from every rule exported by the installed plugin. They run classic
TypeScript with ESLint 8, 9 and 10. ESLint 10 also runs each native backend in its own
process. When upgrading typescript-eslint, update `its/eslint10-plugin-sonarjs/backends.cjs`
to match the backend names exposed by the installed parser’s `ParserOptions` type.

The tests copy the exported rules’ `cb.fixture.js`, `.jsx`, `.ts` and `.tsx` examples into a
temporary project alongside [shared examples](../its/eslint-plugin/fixtures). If a rule
is missing, check its behavior on the failing backend before adding an example. The fixtures
are linted as source text and never executed. The test checks rule IDs across the project.
Keep exact findings and locations in rule tests or dedicated backend regression tests.

Regenerate rule metadata:

```bash
npm run generate-meta
```

Refresh tracked RSPEC rule data explicitly:

```bash
npm run rspec:refresh
```

That refresh uses a dedicated root Maven profile. It syncs RSPEC once during `generate-resources`,
then deploys the JavaScript and CSS rule data during `process-resources`.

Override the default RSPEC branch for one refresh run:

```bash
npm run rspec:refresh -- -Drspec.branch=<rspec-branch>
```

Pin the refresh to an exact RSPEC revision:

```bash
echo "<rspec-commit-sha>" > rspec.sha
npm run rspec:refresh
```

Or pin one refresh run directly from the command line:

```bash
npm run rspec:refresh -- -Drspec.sha=<commit-sha>
```

Refresh RSPEC first, then run the fast local build:

```bash
npm run bbf:latest
```

Validate quickfix declarations:

```bash
npm run validate-quickfix
```

## Baseline CI mismatches

Local builds and CI do not consume RSPEC data the same way:

- Normal local workflows such as `npm run bbf`, `npm run generate-meta`, and `mvn install` reuse
  the tracked JavaScript rule JSON already present in the checkout unless you explicitly run
  `npm run rspec:refresh`.
- In GitHub Actions, `prepare_rspec_rule_data` refreshes RSPEC first and uploads an
  `rspec-rule-data-${github.sha}` artifact. Downstream jobs use that refreshed artifact instead of
  the tracked JSON from the branch.
- The nightly `generated_files_freshness` workflow keeps the tracked JSON on `master` reasonably
  fresh, but pull request CI does not wait for those tracked files to be updated. That job also
  regenerates the tracked README files and opens or updates the generated-files PR. README
  generation is intentionally not part of the normal Maven lifecycle.

Because of that, pull request CI can fail even when the tracked JSON in the branch still looks
consistent.

In other words, CI is validating against freshly refreshed RSPEC data, not only against the metadata
tracked in Git.

One recurring failure class is temporary drift between freshly refreshed RSPEC metadata and the
SonarJS implementation. This can happen in either direction when RSPEC and SonarJS changes merge in
different orders, so `master` can temporarily go red until the lagging side catches up.

One common symptom is:

```text
Mismatch between RSPEC metadata and implementation for fixable attribute in rule ...
```

That error is thrown later in the build when a rule module calls `generateMeta(...)`. Another common
surface is `npm run validate-quickfix`, which can fail with messages such as:

- `RSPEC declares quickfix='covered' but rule has neither fixable nor hasSuggestions`
- `Rule has fixable or hasSuggestions but RSPEC doesn't declare quickfix='covered'`
- `Rule is fixable but meta.ts doesn't export quickFixMessage`

When one of these failures appears in CI:

1. Identify the failing rule and check whether your pull request actually changes that rule.
2. Rebase once on the latest `origin/master` to confirm the mismatch is not already fixed upstream.
3. If the same failure persists after rebasing and the rule is still unrelated to your change,
   treat it as a baseline blocker rather than as work to absorb into your pull request.
4. Determine which side is behind:
   - If RSPEC now says `quickfix='covered'` but the SonarJS rule has neither `fixable` nor
     `hasSuggestions`, the SonarJS implementation usually still needs to catch up.
   - If the SonarJS rule already has `fixable` or `hasSuggestions` but RSPEC does not declare
     `quickfix='covered'`, the RSPEC metadata usually still needs to catch up.
   - If the rule is fixable but `quickFixMessage` is missing, SonarJS metadata still needs to catch
     up.
5. Fix the lagging repository, or wait for the already-merged fix to reach the branch you are
   building.
6. Do not patch unrelated rules or commit unrelated refreshed RSPEC metadata just to make the pull
   request green.

When the mismatch is intentional because your SonarJS pull request depends on an RSPEC change that
is not yet merged on the default RSPEC branch, make that dependency explicit:

- create or update the matching RSPEC pull request
- point the root `rspec.sha` file in the SonarJS branch to a commit from that RSPEC branch
- let CI refresh against that exact RSPEC revision while the two pull requests move together

This is the normal workflow both when adding quickfix support and needing RSPEC to start declaring
`quickfix='covered'`, and when removing quickfix support and needing RSPEC to stop declaring it.
Remove the temporary root `rspec.sha` before merging to `master` once the RSPEC change has landed on
the intended default branch.

Concrete examples:

- `S5914` started failing in CI after refreshed RSPEC metadata declared `quickfix='covered'` before
  the matching SonarJS implementation change had merged. That was fixed on the SonarJS side in
  [#7435](https://github.com/SonarSource/SonarJS/pull/7435).
- `S7743` and `S7761` failed in `validate-quickfix` during an unrelated SonarJS update because the
  RSPEC quickfix metadata was lagging. That was fixed on the RSPEC side in
  [SonarSource/rspec#7088](https://github.com/SonarSource/rspec/pull/7088).

This guidance applies to humans and automated agents alike.

## Reactor order

The `sonar-plugin` reactor builds modules in this order:

1. `api`
2. `javascript-checks`
3. `bridge`
4. `css`
5. `sonar-javascript-plugin`
6. `standalone`

Shared rule metadata and Java rule classes are generated once by the `sonar-plugin` aggregator
before the child modules build. The bridge therefore does not need an artificial dependency on
`javascript-checks` to order metadata generation. The explicit RSPEC refresh path is not part of
this normal reactor flow.

## Fast Java iteration flags

The fast path is implemented with property-activated profiles in `sonar-plugin/pom.xml`. These are
repo-specific toggles, not built-in Maven flags.

### `-Dskip-nodejs`

`-Dskip-nodejs` sets the Node/protobuf generation phases to `none`.

It skips:

- `npm run validate-quickfix`
- `tools/sync-nodejs-versions.mjs`
- `npm run generate-meta`
- `npm run generate-java-rule-classes`
- bridge `npm run bridge:compile`
- bridge `npm run bridge:bundle`
- bridge `npm pack`
- protobuf Java generation for parser and analyze-project gRPC stubs
- copying the packaged bridge tarball into `bridge/target/classes`
- unpacking embedded Node runtimes in `sonar-javascript-plugin`
- CycloneDX SBOM generation and attachment, even when `-Psbom` is also supplied

Important details:

- `npm run generate-meta` reads the tracked local JavaScript rule JSON and does not refresh RSPEC.
- To refresh RSPEC explicitly, or to apply a root `rspec.sha` pin, run `npm run rspec:refresh`.
- `npm run rspec:refresh` uses the configured default RSPEC branch when no SHA pin is active.
- You can override that branch per command with `-Drspec.branch=<rspec-branch>`.
- SHA wins over branch selection: an explicit `-Drspec.sha=...` or a root `rspec.sha` file takes
  precedence over any branch setting.
- The `bridge` module still adds `target/generated-sources` to the Java source roots, so an existing
  generated stub directory can be reused without re-running protobuf generation.
- This flag is intended for Java-only loops after a previous non-skipped build.

Do not use `-Dskip-nodejs`:

- right after `mvn clean`
- on a fresh checkout that has never produced the generated artifacts
- after changing `.proto` files
- after changing bridge TypeScript or bundling inputs
- after changing `package.json` Node version metadata
- after changing RSPEC sync / metadata generation inputs

### `-Dskip-java-generation`

`-Dskip-java-generation` only disables `npm run generate-java-rule-classes`.

Use it when:

- you are iterating on Java code and do not need to regenerate rule classes
- you want to keep Node-based steps enabled but avoid the Java rule generator

It can be combined with `-Dskip-nodejs`.

## What `clean` removes

The clean phase removes the derived outputs that make the fast loop work:

- `sonar-plugin/bridge/target/generated-sources`
- `sonar-plugin/bridge/src/main/resources/org/sonar/plugins/javascript/bridge/node-info.properties`
- `sonar-plugin/sonar-javascript-plugin/src/main/resources/node-info.properties`
- `lib/` and `bin/`
- downloaded rule data under `resources/rule-data`
- generated HTML and derived `rspec.sha` files under `sonar-plugin/javascript-checks/src/main/resources`
  and `sonar-plugin/css/src/main/resources`
- generated rule metadata under `packages/analysis/src/jsts/rules`

Important detail:

- The committed rule JSON under `sonar-plugin/*/src/main/resources/**/rules/**` is preserved by
  `clean`; `generate-java-rule-classes` compiles its profile metadata into the generated Java rule
  indexes used to define built-in quality profiles.
- Because of that, `npm run bbf` after `mvn clean` still reuses the tracked rule JSON and does not
  trigger an RSPEC refresh.
- The per-language `rspec.sha` files are still meaningful in built release artifacts even though
  they are local derived outputs in the workspace: they preserve which RSPEC revision was used to
  build that analyzer version.

Because of that, a common workflow is:

1. Run one regular build with `mvn install`.
2. Iterate with `-Dskip-nodejs` and optionally `-Dskip-java-generation`.
3. Run another regular build whenever you touch generated inputs.

## Maven phase summary

`initialize`

- validates quickfix declarations
- generates `node-info.properties` for the plugin module

`generate-sources`

- generates protobuf Java sources for parser messages
- generates protobuf Java and gRPC sources for analyze-project

`generate-resources`

- reads the plugin module's generated `node-info.properties`
- runs `npm run generate-meta`
- runs `npm run generate-java-rule-classes`
- builds, bundles, and packs the bridge
- generates `bridge/src/main/resources/org/sonar/plugins/javascript/bridge/node-info.properties`

Explicit RSPEC refresh

- `npm run rspec:refresh`
- runs a root-owned, non-recursive Maven profile
- syncs RSPEC once for JavaScript and CSS during `generate-resources`
- runs `npm run deploy-rule-data` during `process-resources`
- does not depend on the `javascript-checks` module lifecycle or hidden file-missing profiles

`process-resources`

- copies the packaged bridge tarball into the bridge module output
- unpacks embedded Node runtimes for plugin packaging

`prepare-package`

- copies the bridge archive from the plugin JAR to the ZIP resources as `bridge.tar.gz`

`prepare-package`, `package` with `-Psbom`

- generates the Maven and production npm CycloneDX BOMs
- merges them into the analyzer-owned `json:cyclonedx` sidecar
- validates the CycloneDX document and checks it against the esbuild dependency metafile
- attaches the merged sidecar for Maven install/deploy

`compile`, `test`, `package`, `verify`, `install`

- compile Java sources
- run unit tests
- assemble plugin artifacts: a single `sonar-javascript-plugin-<version>.jar` (scanner code
  and the bridge, no embedded Node.js runtime) plus a `sonar-javascript-plugin-zip-<version>.zip`
  containing that JAR under `plugin/`, the bridge under `resources/bridge.tar.gz` and the Node.js runtimes under
  `resources/<platform>/...`, built by the `sonar-javascript-plugin-zip` module (`sonar-plugin-zip` packaging)
- run packaging checks (jar and zip size enforcement)
- install artifacts in the local Maven repository

## Notes

- `-Dsurefire.failIfNoSpecifiedTests=false` is useful with `-pl ... -am -Dtest=...` because upstream
  modules in the reactor may not contain the selected test class.
- If the fast path starts failing because generated artifacts are missing or stale, drop the skip
  flags and run a regular `mvn install`.
