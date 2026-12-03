# AGENTS.md

TroopToTask is a military unit management SaaS for personnel tracking, calendar/availability, training records, daily assignments, onboarding workflows, and unit management.

Follow the [verification contract](docs/architecture/DEFINITION_OF_DONE.md#required-commands) for the change and its [rerun rule](docs/architecture/DEFINITION_OF_DONE.md#verification-after-a-fix) after a fix.

Never reset, migrate, delete tables from, delete entries in, or otherwise touch the remote production database. Do not reset or delete tables from the local development database without Robert's explicit permission.

## Working agreement

Robert likes ambitious ideas, simple systems, creative takes, and software that feels obvious. Choose the smallest model that makes correct behavior unsurprising. Inspect the nearest analogous implementation, reuse shared concepts, and keep scope focused. Existing complexity needs a reason to stay; new abstractions need a demonstrated use.

Make the app feel responsive. Use the [performance guidance](docs/architecture/ARCHITECTURE.md#performance) when a change touches request waterfalls, repeated work, data volume or feedback latency.

Ask only when a missing decision materially changes product behavior, scope or a protected boundary. Current user instructions supersede repository and skill guidance. The database protections above and explicit security or release gates are firm. [Operating rules](docs/agents/operating-rules.md) cover execution and communication.

Defects that share state handling, consumers and verification belong in one PR. Split only for an independent outcome, a release or migration dependency, or a review-size limit, and give the reason in the PR body.

## Where to look

- Driving the real app: [verify-trooptotask](.agents/skills/verify-trooptotask/SKILL.md) and `npm run verify:app -- --help`. Use its native browser controls, not an integrated browser, unless Robert asks. Update affected feature recipes alongside behavior changes.
- Tests: [Testing strategy](docs/architecture/TESTING.md).
- Components, route UI, shared styling or app shell: [UI system](docs/agents/ui-system.md).
- Architecture, authorization, provider boundaries, governance, or adding and moving feature code: [Architecture and governance](docs/agents/architecture-governance.md).
- Domain behavior or naming: [Domain docs](docs/agents/domain.md).
- GitHub issues and labels: [Issue tracker](docs/agents/issue-tracker.md).

## Review guidelines

Reviewers, human or bot, flag these. Lint and governance already fail the mechanical rules. These need judgment, and independent acceptance has repeatedly caught them after the review bots passed a PR.

- A state write or navigation after an `await` that does not check the user is still on the same Organization, dialog or request.
- An attribution column (completed by, archived by, saved by) that a client can set, or a SQL test that proves one as a superuser instead of an ordinary signed-in role.
- A region with no skeleton while it loads, layout shift when data arrives, or a failed source that breaks the page instead of showing its load error.
- A layout that breaks below 1024 px or at 390 px.
- A route or feature that restyles a shared component under `src/lib/components/patterns` instead of extending it.
- An audit or persistence write that is not awaited.
- A new or rewritten test that breaks [Testing strategy](docs/architecture/TESTING.md), such as one that still passes when the component renders nothing, or pins copy, mounted-row counts or the real clock.
- A threshold or color computed from a value the UI shows rounded.
- A URL-opened drawer or dialog that stays open after Back.
