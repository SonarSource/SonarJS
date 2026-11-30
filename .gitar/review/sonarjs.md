# SonarJS review guidance

Keep changes focused on the requested behavior. Prefer the simplest complete solution and existing
contracts. State assumptions and material uncertainty. Require evidence for behavior changes; do
not request unrelated refactoring or new abstractions without a current need.

Before changing approval or merge controls, follow
[the Gitar policy and rollout checklist](../../docs/gitar.md).

## Rule development

Use the existing rule-development guidance:

@.claude/rules.md

For applicability changes, follow [the file-classification contract](../../docs/file-classification.md).
Classification belongs in the central pipeline and linter, with rule requirements in metadata.
Check cache keys and inline configuration as well as direct rule tests. Check whether a changed
rule is exported by the public ESLint plugin before describing consumer impact.

## Generated files and canonical definitions

Require changes at the generator or authoritative input, then regenerate consumers. This applies
to RSPEC JSON, `generated-meta.ts`, generated Java checks, rule indexes, protobuf outputs, and
marked generated sections in workflows. Preserve intentionally tracked RSPEC JSON. Generated
changes still need semantic review of rule scope, defaults, quick fixes, and profile membership.
Follow [the RSPEC lifecycle contract](../../docs/rspec-sync-requirements.md).

Reuse canonical configuration names, defaults, schemas, suffix lists, metadata, and capability
tables. If production consumers must duplicate a definition, identify its canonical owner and
generation or synchronization mechanism. For ruling-bot consumers, follow
[the ownership contract](../../.github/actions/ruling_bot/README.md) and regenerate marked sections.
Do not replace canonical definitions with new manually maintained copies.

## Analysis boundaries and modes

For changes to shared analysis infrastructure, check the affected scanner, IDE, and SQAA paths.
Review protobuf conversion at the gRPC boundary, authoritative request contents, operation with
filesystem access disabled, and incremental invalidation. Preserve single-flight analysis and
cancellation semantics. Use [the boundary contract](../../docs/sanitization-boundaries.md),
[the Node cache contract](../../docs/node-analysis-caches.md), and
[the SQAA context contract](../../docs/a3s-context.md) to identify relevant checks. Verify current
source when documentation and implementation differ.

## Validation evidence

Use [the build guide](../../docs/BUILD.md) and [the CI guide](../../docs/CI.md) to choose checks for
the changed behavior. `npm run bbf` runs no tests. Local builds reuse tracked metadata; CI refreshes
RSPEC data. Do not fix unrelated RSPEC drift to make CI green, and remove a temporary root
`rspec.sha` before merging to master.

Check which jobs actually ran. Generated-file freshness, Alpine QA, and other scheduled paths
are not exercised by every PR. Changes confined to those paths need specific validation evidence;
a green PR alone does not cover them. Do not duplicate CI-status conditions in Gitar criteria:
the code host owns required checks.
