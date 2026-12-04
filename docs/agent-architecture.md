---
title: 'Architecture reading map for coding agents'
description: 'The sources that a coding agent must read before it changes or reviews analyzer behavior.'
---

# Architecture reading map for coding agents

Before changing or reviewing behavior, read the applicable sources below and inspect the current
code, callers, and tests. Use the owning documents as the source for each contract. Keep the change
focused on the requested behavior and use existing definitions and helpers where they fit.

If a change needs to alter a contract, compatibility, or architectural ownership, explain the
impact and obtain a maintainer decision unless the change is already authorized. If the sources
disagree, report the conflict and ask for a decision before changing the affected behavior. For
an approved contract change, update the owning document and provide regression evidence in the
same PR.

| Affected area                                            | Read                                                                                                                                                                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rule detection, reporting, or applicability              | [Rule development](../.claude/rules.md), [file classification](file-classification.md)                                                                                                                                            |
| Generated files, rule data, or profiles                  | [Generated sources](generated-sources.md), [RSPEC lifecycle](rspec-sync-requirements.md)                                                                                                                                          |
| Ruling automation                                        | [Ruling-bot ownership](../.github/actions/ruling_bot/README.md)                                                                                                                                                                   |
| Java–Node transport, normalization, or runtime lifecycle | [Boundary](sanitization-boundaries.md), [protocol and lifecycle](grpc-analyze-project-migration.md#runtime-lifecycle-and-ownership), [IDE concurrency](sonarlint-analyze-project-concurrency.md)                                  |
| File discovery or request contents                       | [File stores](file-stores.md), [Node caches](node-analysis-caches.md)                                                                                                                                                             |
| TypeScript options or program construction               | [Options constructors](../packages/analysis/src/jsts/program/tsconfig/options.ts), [program factory](../packages/analysis/src/jsts/program/factory.ts), [TypeScript program creation guide](typescript-program-creation-guide.md) |
| Scanner cache or incremental analysis                    | [Sensor cache](sonar-cache.md), [Node caches](node-analysis-caches.md)                                                                                                                                                            |
| SQAA context recording or replay                         | [A3S context](a3s-context.md), [sensor cache](sonar-cache.md)                                                                                                                                                                     |
| Public custom-rule API                                   | [Hook contracts](custom-rules/ESLINT_HOOKS.md), [API changelog](custom-rules/CUSTOM_RULES_API_CHANGELOG.md)                                                                                                                       |
| Public ESLint rules or configuration                     | [Plugin documentation](../packages/analysis/src/jsts/rules/README.md), [rule changelog](../packages/analysis/src/jsts/rules/CHANGELOG.md)                                                                                         |
| Build, CI, or validation coverage                        | [Build](BUILD.md), [CI](CI.md)                                                                                                                                                                                                    |
| Automated approval or merge controls                     | [Gitar rollout](gitar.md), [risk policy](../.gitar/config/risk.md)                                                                                                                                                                |
