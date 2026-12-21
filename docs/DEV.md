---
title: 'Developer Guide'
description: 'The prerequisites, RSPEC access and development workflow for contributors.'
---

# Developer Guide

## Prerequisites

Install [mise](https://mise.jdx.dev/), then run `mise install` from the repository root. It installs the JDK, Node.js and Maven versions of [`mise.toml`](../mise.toml) and the npm packages. Run `mise run doctor` to check the setup, and `mise tasks` to list the build and test tasks.

### RSPEC Access

The build fetches rule metadata from the private `SonarSource/rspec` repository through
`rspec-maven-plugin`. The generated RSPEC rule metadata JSON published under
`sonar-plugin/*/src/main/resources/**/rules/*/` is tracked in Git. The generated HTML files and
derived `rspec.sha` files remain build artifacts and are not tracked.

For local development, the Maven flow can reuse your existing GitHub CLI login. Running
`gh auth login` is enough on a fresh checkout or after `mvn clean`.

If you already have a token with read access to `SonarSource/rspec`, exporting `GITHUB_TOKEN` still
works as well.

In CI, the token is provided from Vault-managed secrets and passed explicitly to the Maven plugin.

Examples:

1. Reuse your GitHub CLI login:

   ```bash
   gh auth login
   ```

2. Or use a token with read access to `SonarSource/rspec` and export it in your shell:

   ```bash
   export GITHUB_TOKEN="your-token-here"
   ```

3. Restart your terminal or source the file if needed:

   ```bash
   source ~/.zshenv
   ```

`npm run generate-meta` reads the tracked local JavaScript rule JSON already present in the workspace
and regenerates `generated-meta.ts` without contacting GitHub.

To refresh the tracked RSPEC rule data explicitly, run:

```bash
npm run rspec:refresh
```

That command uses a root-owned, non-recursive Maven profile dedicated to RSPEC refresh. It performs
one RSPEC sync for both JavaScript and CSS during `generate-resources`, then deploys the generated
JSON and HTML into the tracked plugin resource directories during `process-resources`.

On an unpinned branch, it refreshes to the latest intended RSPEC revision using either your GitHub
CLI auth or `GITHUB_TOKEN`.

To pin rule data generation to an exact RSPEC revision for branch-local work, write the commit SHA
to `rspec.sha` at the repository root and run `npm run rspec:refresh`. The root `rspec.sha` file is
a temporary local workflow input and must never be committed to `master`.

This is also the standard way to keep a SonarJS pull request aligned with an RSPEC pull request
that is not yet merged on the default RSPEC branch. For example:

- you add a quickfix in SonarJS and need RSPEC to declare `quickfix='covered'`
- you remove quickfix capability in SonarJS and need RSPEC to stop declaring it

In that situation, point the root `rspec.sha` file to the commit on the RSPEC branch that contains
the intended metadata and keep that file in the SonarJS pull request while the dependency is still
unmerged. CI will then refresh against that exact RSPEC revision instead of the default branch.
Remove the temporary root `rspec.sha` before merging to `master` once the RSPEC change has landed on
the intended default branch.

When no SHA pin is active, the refresh uses the configured default RSPEC branch. In the current
SonarJS wiring that default is `dogfood-automerge`.

To refresh from a different RSPEC branch without creating a SHA pin, override the Maven property on
the command line:

```bash
npm run rspec:refresh -- -Drspec.branch=<rspec-branch>
```

For a one-off SHA pin without creating the root `rspec.sha` file, pass the SHA on the command line:

```bash
npm run rspec:refresh -- -Drspec.sha=<commit-sha>
```

There is intentionally no `rspec.branch` file equivalent to the root `rspec.sha` file. Branch
override is an explicit command-line choice, not a tracked or semi-persistent workspace input.

If both a branch and a SHA are provided, the SHA takes precedence for `generate-rule-data`.
Practically, that means:

- an explicit `-Drspec.sha=<commit-sha>` wins over `-Drspec.branch=<rspec-branch>`
- the root `rspec.sha` file wins over the configured default branch
- if a root `rspec.sha` file is present, branch override is ignored until that file is removed

The generated `sonar-plugin/javascript-checks/src/main/resources/rspec.sha` and
`sonar-plugin/css/src/main/resources/rspec.sha` files are derived outputs written during refresh.
They are not separate pin inputs. They are packaged into published release artifacts so an old
release jar still records which RSPEC revision was used during that release build. That
reproducibility trail matters when rebuilding an older SonarJS version from scratch: the SonarJS
release tag tells you the analyzer source, and the packaged `rspec.sha` tells you which RSPEC
revision to rebuild against. For direct Maven commands that generate rule data, pass
`-Drspec.sha=<commit-sha>` to pin the refresh.

You can also use Docker container defined in `./.cirrus/nodejs.Dockerfile` which bundles all
required dependencies and is used for our CI pipeline.

For release procedures, see [RELEASE.md](RELEASE.md).

## Build and run unit tests

On a fresh checkout, or whenever you want the latest RSPEC rule data instead of the tracked JSON
already present in the repository, run `npm run rspec:refresh` before the Maven build commands
below.

If CI starts failing after an RSPEC refresh even though your branch still looks consistent locally,
see [BUILD.md](BUILD.md#baseline-ci-mismatches). Pull request CI validates against freshly refreshed
RSPEC rule data, so temporary merge-order drift between RSPEC and SonarJS can make `master`
temporarily red until the lagging side catches up.

To build the plugin and run its unit tests, execute this command from the project's root directory:

```sh
mvn clean install
```

To skip tests:

```sh
mvn clean install -DskipTests
```

## Integration Tests

First make sure the submodules are checked out:

```sh
 git submodule init
 git submodule update
```

### Plugin Tests

The "Plugin Test" is an integration test which verifies plugin features such as metric calculation,
coverage etc.

```sh
cd its/plugin
mvn clean install
```

### Ruling Tests

The "Ruling Test" is an integration test which launches the analysis of a large code base of
third-party projects (stored as submodules), saves the issues created by the plugin in report files,
and then compares those results to the set of expected issues (stored as JSON files). This test
gives you the opportunity to examine the issues created by each rule and make sure that they are
what you expect.

#### JS/TS

```sh
npm run ruling
```

The generated issues are written under `packages/ruling/actual/<project>/`. The expected issues are
stored under `its/ruling/src/test/resources/expected/<project>/<language>-<ruleId>.json`.

From the project root, run: `npm run ruling-sync`

You can review the Ruling difference by running `sh tools/ruling-debug-script.sh`.

For Vue script integration and compatibility constraints, see
[Type-aware analysis of Vue scripts](vue-type-aware-analysis.md).

#### Java ruling (old way)

```sh
cd its/ruling
mvn verify -Dtest=RulingTest -Dmaven.test.redirectTestOutputToFile=false
```

To review the Ruling difference in SonarQube UI, put the breakpoint on `assertThat(...)` in
`RulingTest.java` and open in the browser the orchestrated local SonarQube. Note that you can fix
the port in `orchestrator.properties files`, e.g. `orchestrator.container.port=9100`.

If everything looks good to you, you can copy the file with the actual issues located at
`its/ruling/target/actual/` into the directory with the expected issues
`its/ruling/src/test/resources/expected/`.

You can review the Ruling difference by running `diff -rq src/test/resources/expected target/actual` from
`its/ruling`.

> :warning: Please note that running ruling tests will remove `node_modules` from the root to avoid
> affecting the results. Run `npm ci` to put them back.

### Debug `node` process during scan

You can run your own Node.js process manually and set the environment variable
`SONARJS_EXISTING_NODE_PROCESS_PORT` with the value of the port where your process is listening to.
When set, SonarJS will not start a new Node process and will send the analysis requests to the
specified port instead. If that process cannot be reached, the analysis fails instead of silently
skipping the affected analysis.

Build and start the same analyze-project runtime that the scanner normally launches:

```sh
npm run bridge:build:fast
npm run bridge:bundle
node bin/server.cjs 50051 127.0.0.1
```

Then set `SONARJS_EXISTING_NODE_PROCESS_PORT=50051` in the scanner environment. The manually
started process is not owned by the scanner and keeps running after the scan finishes.

When using this for the ruling tests, make sure that you run them in series (and not in parallel),
by removing `@Execution(ExecutionMode.CONCURRENT)` from the ruling test.

## Testing in VS Code SonarLint

To patch a local VS Code SonarLint or SonarQube for IDE installation with the latest SonarJS master
build from Repox, see
[Testing VS Code SonarLint with the latest SonarJS master build](./vscode-sonarlint-master-build.md).

## Adding a rule

### Rule Description

1. Create a PR with a rule description in the RSPEC repo as described in the
   [RSPEC create-or-modify-a-rule guide](https://github.com/SonarSource/rspec#create-or-modify-a-rule)
   - Tag the RSPEC with `type-dependent` if the rule relies partially or fully on type information.
     - In practice, this means the implementation uses TypeScript parser services, either directly
       or through shared helpers or wrappers.
     - Direct signals are code paths using `context.sourceCode.parserServices`,
       `isRequiredParserServices(...)`, `services.program.getTypeChecker()`, or ESTree/TypeScript
       node maps such as `services.esTreeNodeToTSNodeMap`.
     - Indirect signals include helpers that wrap the type checker such as
       `getTypeFromTreeNode(...)`, regex rules built with `createRegExpRule(...)`, and wrapped
       `@typescript-eslint` rules whose implementation requires typed services.
     - Do not use `type-dependent` for rules that only inspect TypeScript syntax and never query
       typed parser services.
   - Add a field `dependencies` if your rule should only be executed if it relies on a specific
     import (example: 'react' or 'jest').
   - Add a field `compatibleLanguages` with an array including which languages you support (`js`
     and/or `ts`).

2. Link this RSPEC PR to the implementation issue in this repo
3. Make sure the implementation issue title contains the RSPEC number and name

### Implementing a rule

1. Generate other files required for a new rule. Just choose your options in the prompt of the
   `new-rule` script

```sh
npm run new-rule
```

This script will ask a few questions and:

- generates a `rules/SXXXX` folder
- generates a `rules/SXXXX/index.ts` rule index file
- generates a `rules/SXXXX/rule.ts` file for the rule implementation
- generates a `rules/SXXXX/cb.fixture.js` comment-based test file (empty)
- generates a `rules/SXXXX/cb.test.js` test launcher

It will also update some files which are not tracked by Git as they are automatically generated:

- generates a Java check class for the rule `SXXXX.java`
- updates the `rules/rules.ts` file to include the new rule
- updates the `rules/plugin-rules.ts` file to include the new rule
- updates the `AllRules.java` to include the new rule

2. Update generated files
   - Make sure annotations in the Java class specify languages to cover (`@JavaScriptRule` and/or
     `@TypeScriptRule`)
   - If your rule has configurations, or you are using some from an ESLint rule, override the
     `configurations()` method of the Java check class
     - You can use a `MyRuleCheckTest.java` test case to verify how the configurations will be
       serialized to JSON as shown
       [here](https://github.com/SonarSource/SonarJS/blob/master/sonar-plugin/javascript-checks/src/test/java/org/sonar/javascript/checks/NoEmptyClassCheckTest.java#L30)
   - If writing a rule for test files, make sure the Java class extends the internal
     `org.sonar.javascript.checks.TestFileCheck` instead of `MainFileCheck`. The `new-rule`
     script selects the appropriate base class automatically.
3. Implement the rule logic in `S1234/rule.ts`
   - Prefer using `meta.messages` to specify messages through `messageId`s. Message can be part of
     the RSPEC description, like
     [here](https://sonarsource.github.io/rspec/#/rspec/S4036/javascript#message).
   - If writing a regex rule, use
     [createRegExpRule](https://github.com/SonarSource/SonarJS/blob/master/src/linting/eslint/rules/helpers/regex/rule-template.ts#L52)

4. If possible, implement quick fixes for the rule:
   - If the ESLint fix is at the root of the report (and not in a suggestion), add the message for
     the quick fix in `rules/SXXXX/meta.ts`.
   - Add a code fixture that should provide a quickfix in
     `tests/linter/fixtures/wrapper/quickfixes/<ESLint-style rulekey>.{js,ts}`. The
     [following test](https://github.com/SonarSource/SonarJS/blob/a99fd9614c4ee3052f8da1cfecbfc05ef16e95d1/tests/linting/eslint/linter/wrapper.test.ts#L334)
     asserts that the quickfix is enabled.

## Testing a rule

We support 2 kinds of rule unit-tests: ESLint's
[RuleTester](https://eslint.org/docs/developer-guide/nodejs-api#ruletester) or our comment-based
tests.

### Comment-based testing

These tests are located in the rule folder and they **MUST** be named `*.fixture.*` (where the
extension could be one of `js`, `ts`, `jsx`, `tsx`, `vue`). If options are to be passed to the
tested rule, add a JSON file to the same directory named `cb.options.json`. The file must contain
the array of options.

The contents of the test code have the following structure:

```javascript
some.clean.code();
some.faulty.code(); // Noncompliant [[qf1,qf2,...]] {{Message to assert}}
//   ^^^^^^
// fix@qf1 {{Suggestion description}}
// edit@qf1 [[sc=1;ec=5]] {{text to replace line from [sc] column to [ec] column}}
faulty.setFaultyParam(true);
//     ^^^^^^^^^^^^^^< {{Optional secondary message to assert}}
```

The contents of the options file must be a valid JSON array:

```javascript
// brace-style.json
['1tbs', { allowSingleLine: true }];
```

If your rule depends on a dependency declared in the `package.json` file, you can add the following
clause to your test:

```js
process.chdir(__dirname); // change current working dir to avoid the package.json lookup to up in the tree
```

and define multiple subfolders for your different settings like:

- fixtures/setup-1/cb.test.ts
- fixtures/setup-1/cb.fixture.ts
- fixtures/setup-2/cb.test.ts
- fixtures/setup-2/cb.fixture.ts

You can find an example at [the bottom of this document](#examples).

#### Tests syntax

Given the above test snippet, issue messages (`{{...}}`) and quick fixes (if the rule provides them)
are mandatory. The issue primary location (`// ^^^^`) and secondary location(s) (`// ^^^<`) are
optional.

`Noncompliant` lines will be associated by default to the line of code where they are written. The
syntax `@line_number` allows for an issue to be associated to another line:

```javascript
// Noncompliant@2 [[qf1,qf2,...]] {{Optional message to assert}}
some.faulty.code();
```

Another option is to use relative line increments (`@+line_increment`) or decrements
(`@-line_decrement`):

```javascript
// Noncompliant@+1
some.faulty.code();

another.faulty.code();
// another comment
// Noncompliant@-2
```

#### Secondary locations

Secondary locations are part of
[Sonar issues](https://docs.sonarqube.org/latest/user-guide/issues/). They provide additional
context to the raised issue. In order to use them, you must call the
[toEncodedMessage()](https://github.com/SonarSource/SonarJS/blob/382fd7d4dad2a085ca5ac6d004cb38fe52720cca/src/linting/eslint/rules/helpers/location.ts#L44)
function when reporting the issue message like this:

```javascript
context.report({
   node,
   message: toEncodedMessage(...),
});
```

In order to indicate secondary locations, you must use either `// ^^^^^<` or `// ^^^^>`, the arrow
indicating whether the matching main location is either before or after the secondary one.

As stated before, the message is optional.

\*\*/!\*\* If you have used a secondary location in your test file, you must always report error
messages using
[toEncodedMessage()](https://github.com/SonarSource/SonarJS/blob/382fd7d4dad2a085ca5ac6d004cb38fe52720cca/src/linting/eslint/rules/helpers/location.ts#L44)
in your rule, as it will be expecting it.

#### Quick fixes

Quick fixes refer to both ESLint
[Suggestions](https://eslint.org/docs/latest/developer-guide/working-with-rules#providing-suggestions)
and [Fixes](https://eslint.org/docs/latest/developer-guide/working-with-rules#applying-fixes). In
our comment-based framework both use the same syntax, with the difference that a quick fix ID
followed by an exclamation mark (`!`) will be internally treated as a `fix` with ESLint instead of
as a suggestion. Please note that rules providing fixes **MUST** be tested always with fixes,
otherwise the test will fail with the following error:
`The rule fixed the code. Please add 'output' property.`. On the other side, it is optional to check
against rule suggestions, meaning that even if a rule provides them, the tests can choose not to
test their contents.

The `fix@` comment referring to a quick fix provides the suggestion description and is optional.
Eslint fixes do not support descriptions, meaning a quick fix ID declared with an exclamation mark
(i.e. `qf1!`) must **NOT** have a `fix@` matching comment (i.e. `fix@qf1`).

Each quick fix can have multiple editions associated to it. There are three different kind of
operations to edit the code with quick fixes. Given a quick fix ID `qf`, these are the syntaxes used
for each operation:

- `add@qf {{code to add}}` Add the string between the double brackets to a new line in the code.
- `del@qf` Remove the line
- `edit@qf1 [[sc=1;ec=5]] {{text to replace the range }}` Edit the line from start column `sc` to
  end column `ec` (both 0-based) with the provided string between the double brackets.
  Alternatively, one can conveniently use only `sc` or `ec`. also optional, meaning this syntax can
  be used too:
  - `edit@qf1 {{text to replace the whole line -do not include //Noncompliant comment- }}`

The line affected in each of these operations will be the line of the issue to which the quick fix
is linked to. It is possible to use the line modifier syntax (`@[+|-]?line`). When using line
increments/decrements, keep in mind the base number is the issue line number, not the line of the
quick fix edit comment. Example for rule `brace-style`:

```javascript
//Noncompliant@+1 [[qf!]]
if (condition) {
  doSomething();
}
// edit@qf [[sc=16]] {{}}
// add@qf@+1 {{ doSomething()}}
```

The expected output is:

```javascript
if (condition) {
  doSomething();
}
```

Let's go through the syntax used in this example:

- The test provides a fix (note the `!` after the ID `qf`).
- The line `//Noncompliant@+1 [[qf!]]` means that in the following (`@+1`) line there is an issue
  for which we provide a quick fix.
- The line `// edit@qf [[sc=16]] {{}}` is providing an edit to the same line of the issue, replacing
  the contents after column 16 (`sc=16`) by an empty string (`{{}}`). An alternative with the same
  effect would be `// edit@qf {{if (condition) {}}`, which would replace the whole line by
  `if (condition) {`.
- Lastly, the line `// add@qf@+1 {{ doSomething()}}` will add a new line just after the issue line
  (`@+1`) with the contents `&nbsp;doSomething()`

Note that the length of the list of quick fixes cannot surpass the number of issues declared by `N`
or the number of expected messages unless their matching issue is reassigned (see below).

Quick fixes IDs can be any `string`, they don't have to follow the `qfN` convention. The order of
the list is important, as they will be assigned to the message in the matching position. If one
provides 3 messages and 2 quick fixes which are not to be matched against first and second message,
there are two options:

- A _dummy_ quick fix can be used as placeholder:

```javascript
some.faulty.code(); // Noncompliant [[qf1,qf2,qf3]] {{message1}} {{message2}} {{message3}}
// edit@qf1 {{fix for message1}}
// edit@qf3 {{fix for message3}}
// qf2 is declared but never used --> ignored by the engine
```

- Explicitly set the index (0-based) of the message to which the quick fix refers to with the syntax
  `=index` next to the quick fix ID:

```javascript
some.faulty.code(); // Noncompliant [[qf1,qf3=2]] {{message1}} {{message2}} {{message3}}
// edit@qf1 {{fix for message1}}
// edit@qf3 {{fix for message3}}
```

This last syntax is also needed if multiple suggestions are to be provided for the same issue:

```javascript
some.faulty.code(); // Noncompliant [[qf1,qf2=0]]
// fix@qf1 {{first alternative quickfix description}}
// edit@qf1 {{some.faulty?.code();}}
// fix@qf2 {{second alternative quickfix description}}
// edit@qf2 {{some.faulty && some.faulty.code();}}
```

#### Ruling

Make sure to run [Ruling ITs](#ruling-tests) for the new or updated rule (don't forget to rebuild
the jar before that!).

If your rule does not raise any issue, you should write your own code that triggers your rule in:

- `its/sources/custom/jsts/S1234.js` for code
- `its/sources/custom/jsts/tests/S1234.js` for test code

You can simply copy and paste compliant and non-compliant examples from your RSPEC HTML description.

## Examples

- Security Hotspot implementation: [PR](https://github.com/SonarSource/SonarJS/pull/3148)
- Quality rule implemented with quickfix: [PR](https://github.com/SonarSource/SonarJS/pull/3141)
- Adding a rule already covered by ESLint or its plugins:
  [PR](https://github.com/SonarSource/SonarJS/pull/3134)
- Adding a quickfix for rule covered by ESLint or its plugins:
  [PR](https://github.com/SonarSource/SonarJS/pull/3058)
- Adding a rule covered by ESLint with an ESLint "fix" quick fix:
  [PR](https://github.com/SonarSource/SonarJS/pull/3751)
- Decorate a rule covered by ESLint: [PR](https://github.com/SonarSource/SonarJS/pull/3514)
- Merge 2 ESLint rules:
  [PR](https://github.com/SonarSource/SonarJS/pull/4387/files#diff-0bbe92c0a507bd02fb792be5df80db2ad9d66b30ce7b11b7925ed29121c3b233R22-R44)
- Use comment-based tests with `package.json` dependencies dependent rule:
  [PR](<[TBD](https://github.com/SonarSource/SonarJS/pull/4443/files#diff-92d7c68b7e4cc945d0f128acbd458648eb8021903587c1ee7025243f2fae89d2)>)
- Use ESLint's Rule tester with `package.json` dependencies dependent rule:
  [PR](<[TBD](https://github.com/SonarSource/SonarJS/commit/dc9435738093286869edff742c90d17d74e39b1c#diff-55f5136cfbed4170ed04f718f78f46015d6bb1f78c26403e036136211a333425R154-R213)>)

## Rule Options Architecture

This section explains how rule options (configurations) work across the SonarJS stack.

See [Rule Configuration Patterns](./rule-configuration-patterns.md) for the supported JS/TS and
CSS option shapes, generation rules, and end-to-end typed transport flow.

### Overview

Rule options reach Node.js through the typed analyze-project gRPC contract:

```
SonarQube UI → Java Check Class → AnalyzeProjectService → analyzeProject() → ESLint Linter
                     ↓                       ↓
              configurations()       protobuf Value keeps
              returns typed values   the original types
```

Each rule can have configurable options defined in several places that serve different purposes.

### File Structure for a Rule

Each rule lives in `packages/analysis/src/jsts/rules/SXXXX/` with these key files:

| File                | Purpose                                                                      |
| ------------------- | ---------------------------------------------------------------------------- |
| `rule.ts`           | Rule implementation (ESLint rule factory)                                    |
| `meta.ts`           | Manual metadata: `implementation`, `eslintId`, `schema`, re-exports `fields` |
| `config.ts`         | Option definitions with `fields` array                                       |
| `generated-meta.ts` | Auto-generated: `defaultOptions`, `sonarKey`, `scope`, `languages`           |

### Implementation Types

The `implementation` field in `meta.ts` determines how a rule is structured:

#### `original`

Rules written from scratch for SonarJS. If the rule accepts options, it defines its own JSON Schema
in `meta.ts`. Rules without options don't need a schema or config.ts:

```typescript
// S100/meta.ts
export const implementation = 'original';
export const eslintId = 'function-name';
export * from './config.js';
import type { JSONSchema4 } from '@typescript-eslint/utils/json-schema';
export const schema = {
  type: 'array',
  items: [{ type: 'object', properties: { format: { type: 'string' } } }],
} as const satisfies JSONSchema4;
```

#### `decorated`

Rules that wrap/extend an existing ESLint rule, adding SonarJS-specific behavior. They may
optionally define a `schema` if needed:

```typescript
// S109/meta.ts - no schema, uses external rule's schema at runtime
export const implementation = 'decorated';
export const eslintId = 'no-magic-numbers';
export const externalRules = [
  { externalPlugin: 'typescript-eslint', externalRule: 'no-magic-numbers' },
];
export * from './config.js';
```

```typescript
// S107/meta.ts - explicit schema (when customization is needed)
export const implementation = 'decorated';
export const eslintId = 'max-params';
export const externalRules = [{ externalPlugin: 'eslint', externalRule: 'max-params' }];
export * from './config.js';
export const schema = {/* ... */} as const satisfies JSONSchema4;
```

#### `external`

Rules that directly use an ESLint rule without modification. The schema is inherited from the
external rule at runtime. Some external rules expose user-configurable options via `config.ts`
(e.g., S103, S139, S1441):

```typescript
// S106/meta.ts
export const implementation = 'external';
export const eslintId = 'no-console';
export const externalPlugin = 'eslint';
export * from './config.js';
```

### The `fields` Array (`config.ts`)

The `fields` array is the **source of truth** for rule options. It defines:

- ESLint field names
- Default values (which determine types)
- SonarQube UI descriptions
- Key mappings when SQ and ESLint names differ

```typescript
// S107/config.ts
export const fields = [
  [
    {
      field: 'max', // ESLint option name
      displayName: 'maximumFunctionParameters', // SonarQube UI name (optional)
      description: 'Maximum authorized...', // Shows in SQ UI
      default: 7, // Default value & type inference
    },
  ],
] as const satisfies ESLintConfiguration;
```

#### Field Properties

| Property      | Required              | Purpose                                                                     |
| ------------- | --------------------- | --------------------------------------------------------------------------- |
| `field`       | Yes                   | ESLint/schema key name                                                      |
| `default`     | Yes                   | Default value; also determines type (`number`, `string`, `boolean`, arrays) |
| `description` | **For SQ visibility** | Makes the option visible in SonarQube UI                                    |
| `displayName` | No                    | SonarQube key if different from `field`                                     |
| `items`       | For arrays            | `{ type: 'string' }` or `{ type: 'integer' }`                               |
| `fieldType`   | No                    | Override SQ field type (e.g., `'TEXT'`)                                     |

### Making Options Visible in SonarQube

**A field is only visible in SonarQube if it has a `description`.**

The Java code generator (`tools/generate-java-rule-classes.ts`) checks:

```typescript
function isSonarSQProperty(property): property is ESLintConfigurationSQProperty {
  return property.description !== undefined;
}
```

Fields without `description` are internal-only defaults that users cannot configure.

**Example - S109 (Magic Numbers):**

```typescript
// S109/config.ts - NO descriptions, so not exposed in SQ
export const fields = [
  [
    { field: 'ignore', default: [0, 1, -1, 24, 60] }, // Internal only
    { field: 'ignoreDefaultValues', default: true }, // Internal only
  ],
] as const satisfies ESLintConfiguration;
```

**Example - S2068 (Hardcoded Credentials):**

```typescript
// S2068/config.ts - HAS description, so visible in SQ
export const fields = [
  [
    {
      field: 'passwordWords',
      items: { type: 'string' },
      description: 'Comma separated list of words identifying potential passwords.',
      default: ['password', 'pwd', 'passwd', 'passphrase'],
    },
  ],
] as const satisfies ESLintConfiguration;
```

### Key Mapping: SonarQube ↔ ESLint

When SonarQube and ESLint use different names for the same option:

| SonarQube Key               | ESLint Key | Mapping                                                 |
| --------------------------- | ---------- | ------------------------------------------------------- |
| `maximumFunctionParameters` | `max`      | `displayName: 'maximumFunctionParameters'` in config.ts |
| `format`                    | `format`   | No `displayName` needed (same name)                     |

The generated Java rule class reads the SonarQube property named by `displayName` and emits a typed
configuration object using the ESLint `field` name. `AnalyzeProjectMessages` preserves that object
as protobuf `Value` messages.

### JSON Schema vs `fields`

| Aspect           | JSON Schema (`meta.ts`)       | `fields` (`config.ts`)                |
| ---------------- | ----------------------------- | ------------------------------------- |
| **Purpose**      | ESLint validation             | SQ UI + defaults + key mapping        |
| **Used by**      | ESLint at runtime             | Java codegen, meta generation, linter |
| **Required for** | `original` rules with options | All rules with options                |
| **Defines**      | Structure & constraints       | Defaults, descriptions, SQ keys       |

**Important:** The schema is for ESLint validation. The `fields` array provides default values and
metadata for SonarQube integration. For `original` rules with options, both schema and fields must
be kept in sync manually. For `decorated`/`external` rules, the schema is inherited from the
external rule at runtime.

### `defaultOptions` in `generated-meta.ts`

The `npm run generate-meta` script reads `fields` and generates `defaultOptions`:

```typescript
// generated-meta.ts (auto-generated)
export const meta = {
  // ...
  defaultOptions: [
    { format: '^[_a-z][a-zA-Z0-9]*$' }, // From fields[0][0].default
  ],
};
```

This is extracted using the `defaultOptions()` helper from `helpers/configs.ts`.

### How Options Flow at Runtime

#### SonarQube workflow

1. **Java Side**: `@RuleProperty` fields are read, `configurations()` returns typed `List<Object>`
   (e.g., `Map.of("max", 7)`)
2. **Transport**: `AnalyzeProjectMessages` converts those Java values to protobuf `Struct`/`Value`
   while preserving their types
3. **Linter**: `linter.ts:createRulesRecord()` merges defaults with user config:
   ```typescript
   rules[`sonarjs/${rule.key}`] = [
     'error',
     ...merge(defaultOptions(ruleMeta.fields), rule.configurations),
   ];
   ```

### Adding Options to an Existing Rule

1. **Update `config.ts`** with the new field in the `fields` array
2. **Add `description`** if it should be visible in SonarQube
3. **Update `meta.ts` schema** (for `original`/`decorated` rules) to match
4. **Run `npm run generate-meta`** to update `generated-meta.ts`
5. **Run `npm run generate-java-rule-classes`** to update Java check classes

### Common Patterns

#### Object-style configuration (most common):

```typescript
// config.ts
export const fields = [
  [
    { field: 'max', description: '...', default: 7 },
    { field: 'ignoreIIFE', description: '...', default: false },
  ],
] as const satisfies ESLintConfiguration;

// ESLint receives: [{ max: 7, ignoreIIFE: false }]
```

#### Primitive configuration:

```typescript
// config.ts
export const fields = [
  { default: '^[a-z]+$' }, // Single non-array element
] as const satisfies ESLintConfiguration;

// ESLint receives: ['^[a-z]+$']
```

#### Array options (comma-separated in SQ):

```typescript
// config.ts
export const fields = [
  [
    {
      field: 'passwordWords',
      items: { type: 'string' }, // Required for Java codegen
      description: 'Comma separated list...',
      default: ['password', 'pwd'],
    },
  ],
] as const satisfies ESLintConfiguration;

// SQ sends: "password,pwd,secret"
// ESLint receives: [{ passwordWords: ['password', 'pwd', 'secret'] }]
```

## Misc

- Use issue number for a branch name, e.g. `issue-1234`
- You can use [AST explorer](https://astexplorer.net/) to explore the tree share. Use the `regexpp`
  parser when implementing a Regex rule.
- [ESlint's working with rules](https://eslint.org/docs/developer-guide/working-with-rules)

## Issue tracking

### Working on a rule

You don't need to make separate Jira tickets for RSPEC and rule implementation, a single one is good
enough.

Add a link to the RSPEC PR from the SonarJS PR as shown in
[this example](https://github.com/SonarSource/SonarJS/pull/4802#issue-2505105904).

## Custom stylesheet dialect suffixes

`sonar.css.file.suffixes` selects all standalone stylesheets to discover. Its default value is
`.css,.less,.scss,.sass`. All these files belong to the CSS language.

The SCSS, Sass, and Less suffix settings select the parser and rules for discovered files. Their
defaults are `.scss`, `.sass`, and `.less`, respectively. Other discovered suffixes use plain CSS.
Custom dialect suffixes must be listed in both the general discovery setting and the dialect setting.

For example, to retain the standard extensions and add custom ones:

```properties
sonar.css.file.suffixes=.css,.less,.scss,.sass,.custom-css,.custom-scss,.custom-sass,.custom-less
sonar.css.scss.file.suffixes=.scss,.custom-scss
sonar.css.sass.file.suffixes=.sass,.custom-sass
sonar.css.less.file.suffixes=.less,.custom-less
```

Configured values replace the defaults for that setting. Defaults apply only when a setting is
absent. An empty general list disables standalone stylesheet discovery. An empty dialect list
removes its parser associations but does not change discovery. Suffixes are case insensitive and
may be written with or without a leading dot. A suffix can appear in the general list and one
dialect list. A suffix in more than one dialect list causes a configuration error. To move an
extension to another dialect, remove it from its original dialect list.
Compound suffixes such as `.sass.tpl` are supported. When dialect associations overlap, the longest
matching suffix determines the dialect, so `.sass.tpl` takes precedence over `.tpl`.

The selected dialect controls parsing, CSS-only rule applicability, and dialect-aware checks such
as Sass annotations. HTML and Vue style blocks continue to use their `lang` attributes; their
container suffixes are configured through `sonar.javascript.css.additional.file.suffixes`.
