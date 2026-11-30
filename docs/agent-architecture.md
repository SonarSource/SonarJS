# Architecture constraints for coding agents

This is the required-reading map for implementation, review, and CI fixes. The linked documents
own their detailed contracts; this map does not replace them.

## Before changing behavior

1. Identify the affected areas below and read their owning contracts before proposing or applying
   a change. A link is a reading requirement, not evidence that its contents are already loaded.
2. Inspect current code, callers, and tests. Identify the affected scanner, IDE, SQAA, public ESLint
   plugin, and custom-rule consumers. Use existing helpers, definitions, and architectural boundaries.
3. Keep changes focused on the requested behavior. State assumptions and material uncertainty.
   Prefer the simplest complete solution; do not add unrelated refactoring or new abstractions
   without a current need.
4. Preserve documented constraints. If the change requires a material change to a contract,
   compatibility, or architectural ownership, explain the reason, affected behavior, and tradeoff.
   Obtain a maintainer decision before implementing that part unless it is already authorized.
5. If code, tests, and documentation conflict, inspect dates and current owners, then report the
   conflict. Do not silently choose one, restore an old design, weaken tests, or rewrite the contract
   to justify a proposed change. During review, identify the affected contract and observable impact.
6. For an approved behavior or contract change, update the owning documentation and add appropriate
   regression evidence in the same PR. Changed snapshots alone do not establish correctness.

## Canonical definitions and generated files

Reuse canonical configuration names, defaults, schemas, suffix lists, metadata, and capability
tables. If production consumers must duplicate a definition, identify its owner and generation or
synchronization mechanism. Do not add another manually maintained copy.

Edit the authoritative input or generator and regenerate consumers. This includes RSPEC JSON,
`generated-meta.ts`, generated Java checks, rule indexes, protobuf outputs, and marked workflow
sections. Preserve intentionally tracked RSPEC JSON. Follow the owning lifecycle contract below.

## Required reading by affected area

Read every applicable row, including dependencies of the files being edited.

| Affected area                                            | Read before changing                                                                                                                                                                                                                                                             | Preserve                                                                                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rule detection, reporting, or applicability              | [Rule development](../.claude/rules.md), [file classification](file-classification.md)                                                                                                                                                                                           | Conservative reporting when information is inconclusive; central classification, metadata-driven applicability, cache keys, and inline-configuration filtering.          |
| Generated rule data, profiles, or build inputs           | [RSPEC lifecycle](rspec-sync-requirements.md), [build](BUILD.md)                                                                                                                                                                                                                 | Canonical RSPEC inputs and tracked JSON; regenerate consumers instead of editing generated outputs by hand. Review scope, defaults, quick fixes, and profile membership. |
| Ruling automation or its generated consumers             | [Ruling-bot ownership](../.github/actions/ruling_bot/README.md)                                                                                                                                                                                                                  | Canonical configuration and provenance definitions, generated sections, freshness, ownership, and failure visibility.                                                    |
| Java–Node transport, normalization, or runtime lifecycle | [Boundary](sanitization-boundaries.md), [protocol and lifecycle](grpc-analyze-project-migration.md), [IDE concurrency](sonarlint-analyze-project-concurrency.md)                                                                                                                 | Protobuf conversion at the boundary; normalized internal types; runtime ownership, single-flight execution, queued requests, and request-scoped cancellation.            |
| File discovery, helper discovery, or request contents    | [File stores](file-stores.md), [Node caches](node-analysis-caches.md)                                                                                                                                                                                                            | Separate source selection from helper discovery; authoritative request contents; operation with filesystem access disabled; per-store invalidation.                      |
| TypeScript options or program construction               | [ProgramOptions design](branded-program-options.md), [TypeScript pitfalls](typescript-program-creation-guide.md), [current options constructors](../packages/analysis/src/jsts/program/tsconfig/options.ts), [program factory](../packages/analysis/src/jsts/program/factory.ts) | Existing branded constructors and program factories; distinguish raw JSON conversion from restoration of already normalized options.                                     |
| Scanner cache or incremental analysis                    | [Sensor cache](sonar-cache.md), [Node caches](node-analysis-caches.md)                                                                                                                                                                                                           | Separate platform persistence from Node in-memory caches and SQAA context; preserve cache eligibility, payload checks, and invalidation.                                 |
| SQAA context recording or replay                         | [A3S context](a3s-context.md), [sensor cache](sonar-cache.md)                                                                                                                                                                                                                    | Fresh recording with normal sensor-cache reuse; authoritative replay context; publication and failure semantics.                                                         |
| Public custom-rule API                                   | [Hook contracts](custom-rules/ESLINT_HOOKS.md), [API changelog](custom-rules/CUSTOM_RULES_API_CHANGELOG.md)                                                                                                                                                                      | External plugin compatibility, supported hooks, profile activation, and documented API changes. Check current source and release state before relying on version claims. |
| Public ESLint rules or configuration                     | [Plugin documentation](../packages/analysis/src/jsts/rules/README.md), [rule changelog](../packages/analysis/src/jsts/rules/CHANGELOG.md), [classification](file-classification.md)                                                                                              | Exported rule keys, names, options, and consumer-specific behavior. Check whether the affected rule is exported.                                                         |
| Build, CI, or validation coverage                        | [Build](BUILD.md), [CI](CI.md)                                                                                                                                                                                                                                                   | Local versus CI metadata inputs; required checks; scheduled-only coverage; no unrelated RSPEC fixes or temporary root `rspec.sha` on master. `bbf` runs no tests.        |
| Automated approval or merge controls                     | [Gitar rollout](gitar.md), [risk policy](../.gitar/config/risk.md)                                                                                                                                                                                                               | Required human decisions, approval freshness, and code-host checks. A green review or small diff does not establish Low risk.                                            |

Some references are dated design notes or source audits. In particular, the `ProgramOptions` design
document's original helper names and single-brand count do not describe all current constructors.
Read it for the design rationale together with the linked current owners; do not recreate its old
function layout. Apply the conflict process above when a dated detail affects the proposed change.
