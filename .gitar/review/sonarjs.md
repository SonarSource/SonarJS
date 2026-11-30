# SonarJS review guidance

Apply the [shared architecture guidance](../../docs/agent-architecture.md), loaded for every Gitar
agent through `.gitar/instructions/architecture.md`. Read the applicable contracts before reviewing
the affected behavior. Follow its maintainer-decision process for proposed contract changes and
conflicts between documentation, tests, and implementation.

For a contract violation, name the owning document, the changed path, and the observable impact.
Distinguish an approved contract change with regression evidence from an unexplained change to
existing behavior. Review generated changes for semantic effects as well as generation freshness.

## Validation evidence

Check which jobs actually ran. Generated-file freshness, Alpine QA, and other scheduled paths
are not exercised by every PR. Changes confined to those paths need specific validation evidence;
a green PR alone does not cover them. Do not duplicate CI-status conditions in Gitar criteria:
the code host owns required checks.
