# SonarJS agent guide

## Scope

SonarJS analyzes JavaScript, TypeScript and CSS for SonarQube Server, SonarQube Cloud and SonarQube for IDE. It also analyzes the code embedded in HTML, Vue and YAML files. It publishes the `eslint-plugin-sonarjs` npm package from the same rules.

- `packages/`: the Node.js analysis server (the bridge), in TypeScript. The rules are in `packages/analysis/src/jsts/rules/`.
- `sonar-plugin/`: the Java plugin (Maven). It starts the analysis server and gives the custom-rules API.
- `its/`: the plugin integration tests, the ESLint plugin tests and the ruling tests. The ruling sources are in the `its/sources/projects` submodule.
- `tools/`: the build and generation scripts.

## Commands

Run `mise install` to install the tools and the npm packages. Use `mise run doctor` to check the tools for all task groups. Use `mise run doctor:test:bridge` to check just one group.

Run the smallest `mise` check that covers the files you changed. CI runs the same tasks. List them with `mise tasks`.

- `packages/`: `mise run test:bridge` and `mise run lint:bridge`. `mise run build:bridge` compiles without tests. `mise run test:bridge:files <file>...` runs only the given test files.
- `sonar-plugin/`: `mise run build:plugin`. It also installs the plugin in the local Maven repository for the integration tests.
- ESLint plugin: `mise run build:eslint-plugin`, then `mise run test:eslint-plugin`.
- `its/plugin/`: `mise run test:its:fast` or `mise run test:its:plugin`, after `mise run build:plugin`. `its/plugin/sonarlint-tests/`: `mise run test:its:sonarlint`, after `mise run build:plugin`.
- `packages/ruling/`: `mise run test:ruling:bridge`. `its/ruling/`: `mise run test:ruling:plugin`, after `mise run build:plugin`.
- `.github/`: `mise run test:ci`.

Run `git push` as a separate command. Do not chain it with an edit or a commit. The pre-push agent hook checks the files before the command starts.

Export `ARTIFACTORY_ACCESS_TOKEN` before `mise install` to get the npm packages from Repox. Without it, npm uses your own npm registry.

## Constraints

- The repository is public, also the agent instructions and the documentation. Do not write internal URLs, credentials, customer names or roadmaps.
- Use two-space indentation, LF line endings, single quotes and trailing commas. The pre-commit hook formats the staged files with Prettier.
- Keep the license headers of the source files (see the license configuration in `pom.xml`).
- Do not edit generated files by hand, for example `generated-meta.ts` and the Java check classes in `sonar-plugin/javascript-checks/`. See the [build guide](docs/BUILD.md) to regenerate them.
- For RSPEC-related CI failures, follow [baseline CI mismatches](docs/BUILD.md#baseline-ci-mismatches). Do not change unrelated rules or commit unrelated RSPEC data to make CI pass.
- Rules use the ESLint visitor pattern. When a type or a condition is unknown, do not report an issue. Use the [central file classification](docs/file-classification.md), not a classification in a rule.
- Before you add a helper, look for an existing one. Put a new shared helper in a shared module, not in a rule.
- The custom-rules API and the ESLint rule keys, names and options are public interfaces. Record their changes in the [custom-rules API changelog](docs/custom-rules/CUSTOM_RULES_API_CHANGELOG.md) or the [ESLint rules changelog](packages/analysis/src/jsts/rules/CHANGELOG.md).
- Do not change the Marketing section of `README.md` without its owners.
- Update the documentation in the same change when you change the build or a workflow.
- Read the [Gitar policy and rollout checklist](docs/gitar.md) before you enable automated approval or merging.

## Documentation

- [Technical documentation](docs/index.md) and its [conventions](docs/documentation-conventions.md)
- [Build guide](docs/BUILD.md), [CI guide](docs/CI.md) and [development setup](docs/DEV.md)
- [Rule development guidelines](.claude/rules.md)
- Agent skills: `.agents/skills/<name>/SKILL.md`. `.claude/skills` links to the same directory. `.claude/skills` is a symbolic link. On Windows without Developer Mode, Git writes it as a text file, and `mise install` shows a warning. To repair it, turn on Developer Mode, then run `git config core.symlinks true && git checkout -- .claude/skills`.
- Ownership: [CODEOWNERS](.github/CODEOWNERS)
- Rule specifications: [RSPEC](https://github.com/SonarSource/rspec)
