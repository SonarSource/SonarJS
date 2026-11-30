# Merge criteria

Only arm auto-merge when Gitar's current whole-PR risk assessment is **Low** under the configured
organization and repository risk policies, and the PR meets all approval criteria.

Withhold auto-merge when risk is missing, unavailable, unrecognized, stale, Medium, or High.
An earlier approval or a PR label does not establish current Low risk.

The code host must enforce required reviews and CI checks before merging.
