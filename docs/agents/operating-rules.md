# Agent operating rules

## Scope and decisions

Complete the authorized outcome, including required consumers, cleanup and verification. Routine local edits, read-only investigation and the prescribed local checks need no further approval. Inspect lifecycle scripts and environment targets before commands that could reach services or data. Database work follows the [isolated database checks](../architecture/DEFINITION_OF_DONE.md#isolated-database-checks).

Ask a focused question only when missing information would materially change the result or an action needs authorization not yet given, and continue independent work meanwhile. A status question or correction steers the active task; it does not cancel remaining work.

When a repo or skill instruction requires a pause, link the file, quote the rule and name the unresolved decision. Prepare the reviewable result before asking for an external action. Publication, communication, merge and deployment need authorization covering that action; a local implementation request does not supply it. Robert's own "ship it" (the global `ship-it` skill) authorizes that change's actions as the skill lists them.

Skills add no scope or external-action permission. Avoid concurrent writes to the same files or shared test services, and verify the integrated result. Match review depth to risk: equivalence for mechanical changes, deeper review for authorization, persistence or changed behavior. Optional style suggestions are not gates.

For owner-accepted non-blocking bugs, use authorized tracker publication to file a concise GitHub issue with `chore` and the appropriate triage label. Put the likelihood of hitting it in normal work at the top, with a short rationale.

## Where the skill pack differs

- Keep short tasks local. Crossing a function boundary alone does not require an arena or delegated implementation.
- Preserve required provider and permission boundaries even when they have one implementation.
- Use the repository's [verify-trooptotask](../../.agents/skills/verify-trooptotask/SKILL.md), [create-verification-skill](../../.agents/skills/create-verification-skill/SKILL.md) and [maintain-verification-skill](../../.agents/skills/maintain-verification-skill/SKILL.md), not same-named global skills.
- Assess each review-bot comment on its merits. Do not wait on a bot that reports a rate limit or skip.
- No Graphite or stack topology changes.

## Communication and completion

Robert has technical experience but is not overly technical. Lead with the outcome, use plain language and briefly explain unfamiliar terms. Report what changed, verification results and remaining limitations without a work-log transcript.

Record each required check as passed, failed or unavailable, and keep the task open when required evidence is missing. Tell Robert before merge when a schema change needs a separately operated remote migration; never run it yourself.
