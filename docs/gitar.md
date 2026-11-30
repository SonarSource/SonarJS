# Gitar review and merge policy

SonarJS keeps approval, merge, and risk criteria in `.gitar/config/`. Review guidance is in
`.gitar/review/`, and automated checks are in `.gitar/rules/`. Root agent instruction files are loaded
automatically.

`.gitar/instructions/architecture.md` loads [the architecture required-reading map](agent-architecture.md)
and `.claude/rules.md` through Gitar's `@path` includes for every Gitar agent, including implementation,
review, and CI failure fixing. The shared map requires the agent to read the applicable contracts;
ordinary Markdown links do not expand those documents into its initial instructions. Detailed
decisions remain in their owning documents. The review guidance uses this same map.

Approval and merge criteria require a current Low whole-PR risk assessment. Review findings and
the code host's required checks still apply. Approval and merge criteria are read from the default
branch, so their changes take effect after merge. These files do not enable automation settings.

See Gitar's [approval](https://docs.gitar.ai/features/code-review/auto-approve),
[merge](https://docs.gitar.ai/features/code-review/auto-merge), and
[risk](https://docs.gitar.ai/features/code-review/risk-triage) documentation.

## Before enabling unattended merging

1. Confirm the Gitar dashboard's approval and merge settings for SonarJS. If auto-merge is enabled
   across the organization, use **Require `.gitar/config/merge.md`** for explicit repository opt-in.
2. Confirm GitHub requires the aggregate `promote` check and the other expected checks on the target
   branch. CI status belongs in GitHub controls, not Gitar's natural-language criteria.
3. Configure GitHub to invalidate an old approval after a new push. Do not rely only on Gitar's
   later reassessment and approval revocation to close the merge window.
4. Verify live behavior with a Low-risk prose change, a behavior change that must withhold approval
   and auto-merge, and a Low-risk approved PR followed by a behavior-changing push. In the last
   case, verify that merging remains blocked while reassessment runs.
5. Confirm the intended Jira workflow. `gh-action-lt-backlog/SubmitReview@v2` ignores bot reviewers,
   so Gitar approval does not perform the human-review **Approve** transition. This configuration
   does not change that action.

Merging repository instructions is not evidence that these operational checks passed. Record live
results before enabling unattended merging.
