# CLAUDE.md

This file provides guidance for Claude Code when working with the SonarJS repository.

## Project Overview

SonarJS is a static code analyzer for JavaScript, TypeScript, and CSS, developed by SonarSource. It provides:

- JavaScript and TypeScript rules with advanced pattern matching and control flow analysis
- CSS rules for style analysis
- Integration with SonarQube and SonarCloud
- An ESLint plugin (`eslint-plugin-sonarjs`)

## Project Structure

```
SonarJS/
├── packages/                    # TypeScript source code
│   ├── analysis/                # Shared analysis pipeline and language analyzers
│   │   ├── src/jsts/rules/      # JS/TS rule implementations and unit tests
│   │   ├── src/css/             # CSS analyzer
│   │   ├── src/html/            # HTML/Vue template support
│   │   ├── src/yaml/            # YAML support
│   │   └── tests/              # Analysis integration and unit tests
│   ├── grpc/                    # Node.js gRPC services and protobuf boundary
│   ├── ruling/                  # JS/TS project ruling tests
│   └── shared/                  # Shared utilities
├── sonar-plugin/                # Maven-based Java plugin
│   ├── sonar-javascript-plugin/ # Main plugin artifact
│   ├── javascript-checks/       # Auto-generated Java check classes
│   └── ...
├── its/                         # Integration tests
├── tools/                       # Build and generation scripts
└── lib/                         # Compiled bridge output (build artifact)
```

## Build Commands

```bash
npm run bbf                     # Fast JS/TS build (no tests)
mvn install -DskipTests         # Complete build without Java tests
```

See `/build` for the full build pipeline reference.

## Code Style

- 2 spaces indentation, LF line endings, single quotes, trailing commas
- Formatting enforced via pre-commit hooks

## Repo-wide agent guidance

- The guidance in this section applies to any automated coding agent working in this repository, not
  only Claude Code.
- For RSPEC-related baseline CI failures, follow
  [`docs/BUILD.md#baseline-ci-mismatches`](docs/BUILD.md#baseline-ci-mismatches).
- Do not patch unrelated rules or commit unrelated refreshed RSPEC metadata just to make a pull
  request green.

## Important Notes

- See [the Gitar policy and rollout checklist](docs/gitar.md) before enabling automated approval
  or merging.
- `generated-meta.ts` files are auto-generated from RSPEC — do not edit manually
- Java check classes in `sonar-plugin/javascript-checks/` are auto-generated
- Rules use ESLint's visitor pattern
- **Keep docs up to date** when changing build processes or workflows
- See `.claude/rules.md` for rule development guidelines
- See `.claude/skills/` for task-specific skills: `/build`, `/test-rule`, `/ruling`, `/new-rule`, `/rule-options`, `/rule-implementation`, `/helpers`, `/tests`, `/test-quality-standards`
