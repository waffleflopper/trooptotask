# Definition of Done

`npm run gate` and `npm run build` pass on every change. This file covers the evidence for database changes, changed user journeys and pull requests. Record failed, skipped and unavailable checks as such.

## Recording evidence

Record what you verified in the PR body: the candidate revision, the checks and their results, and what you drove and saw. Visible UI changes carry screenshots. Raw captures stay in ignored local scratch space and are never committed or uploaded. Use synthetic values, and never publish credentials or token-bearing URLs. Preserve guards, scan paths and budgets: no bypasses, allowlists, inflated thresholds or reduced scan coverage.

A user-visible feature or workflow change puts a proposed What's New entry in the PR body. Robert publishes it from Admin, Announcements, What's New.

### Reviewable diff

Before requesting review, count all added, modified and deleted files against the PR base and compare with the review tool's limits. Split oversized work into cohesive PRs without shrinking acceptance. Before adding `run-ci`, include the [review record](../ci.md#review-coverage) in the PR body. If a bot skips, hits a rate limit or covers only part of the diff, obtain an independent review of the full candidate.

## Which tests to write

Add a test only when a realistic bug would fail it and types, lint, svelte-check or another test would not. Good targets are authorization and scope checks, authentication, the payload sent to Supabase or another service, input validation, audit writes, and logic where a wrong answer is silent: date ranges, expiry, imports and exports, ordering.

Don't add tests for timers or debounce, rendering, focus and other DOM basics, shapes the types already prove, small formatting helpers, calls to your own mocks, or test helpers. Cover a parameter matrix with one case per distinct rule. Each new test file costs import and setup time on every CI run, so add a case to an existing file when one fits.

`npm run gate` holds browser-environment test files, fake-timer advancing and `waitFor` calls to the counts in `scripts/test-budget.json`. Raise a count only when the PR body names the bug that only the new test catches. [purge-low-signal-tests](../../.agents/skills/purge-low-signal-tests/SKILL.md) holds the full rules Robert's periodic purge applies.

## Computer-use flow evidence

For changed user journeys, drive the affected flows with [verify-trooptotask](../../.agents/skills/verify-trooptotask/SKILL.md). Derive expected results from the requirement, not from what the app does. Keep baseline and final observations distinct. Record role, scope, steps, and expected and observed results, including denied and error states, keyboard and focus behavior, and persistence after reload where relevant.

Direct API and SQL checks prove their own boundaries; they do not replace visible interaction. If a path is unreachable, record the attempt and the blocker. Documentation-only changes need no invented journeys.

## Isolated database checks

Database changes need fresh migration replay, upgrade from the existing chain, and the SQL contract and RLS checks. `scripts/ci/database.py` runs them in a disposable stack. Make sure `supabase test db` resolves to a disposable stack, never existing local data.

A change to a persistence adapter, or to a rule its contract tests pin, passes `npm run test:db`. Pin a new persistence rule in a `*.contract.test.ts` file, never in an in-memory fake ([ADR 0014](adrs/0014-database-owns-persistence-rules.md)).

Verify allowed and denied Organization, Group and privilege cases, effective functions, grants, triggers and foreign keys, and retained row identities and values before and after upgrade. Clean up only what the check created. An unavailable database check blocks database acceptance; it never passes.

A completed schema change that needs a remote migration, hosted configuration or deployment follow-up must be called out to Robert before merge. Never run it as part of verification.
