# SonarJS risk policy

Assess the whole PR and use the highest applicable risk. Assess changed behavior, not diff size,
file extension, bot authorship, or dependency update type. Uncertain impact is at least Medium.
These instructions can raise the organization's assessment, but cannot lower it.

## Low

Use Low only when the change preserves existing behavior and interfaces. Examples include prose
corrections, formatting that preserves semantics, and additional tests that preserve existing
assertions and validation.

A prose-only correction in a sensitive subsystem can still be Low. Compiler or linter directives,
changed test expectations, and agent instructions are not automatically prose-only or Low risk.

## At least Medium

- Changes to rule detection, messages, issue locations, quick fixes, applicability, or defaults.
- RSPEC metadata or quality-profile changes that affect analysis behavior.
- Parser, compiler, ESLint, Stylelint, or analysis-plugin upgrades, including patch releases.
- Dependency patches under `patches/` that change behavior.
- Changes to Maven or npm generation, dependency resolution, or packaging behavior.
- Agent instructions that change how code is produced or reviewed. Instructions that affect
  approval, merge controls, or required validation are High.
- Changed test expectations or removed assertions when their effect on regression coverage is
  uncertain. Assess the underlying behavior change as well.

## High

- Changes to shared parsing, type resolution, TypeScript program selection, or cache correctness.
- Changes to SQAA context recording or replay, authoritative request contents, or operation with
  filesystem access disabled.
- Changes to Java–Node or external gRPC contracts, single-flight analysis, cancellation, or process
  lifecycle behavior.
- Changes to release, signing, secrets, or artifact-promotion behavior.
- Changes to approval or merge policy, required validation, or enforcement of those controls.

For changes that affect more than one analysis mode or consumer, include all affected paths in the
assessment. A clean review or green CI does not lower the change's impact.
