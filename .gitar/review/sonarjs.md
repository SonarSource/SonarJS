# SonarJS review guidance

Use the [shared architecture reading map](../../docs/agent-architecture.md) to find the applicable
contracts.

For a contract violation, name the owning document, the changed path, and the observable impact.
Distinguish an approved contract change with regression evidence from an unexplained change to
existing behavior. Review generated changes for semantic effects as well as generation freshness.

Check which CI jobs ran and compare their coverage with the affected paths. Ask for evidence for
paths that the PR checks did not exercise.
