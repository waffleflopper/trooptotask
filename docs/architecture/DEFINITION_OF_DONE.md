# Definition of Done

Work is done when its declared acceptance evidence exists and the checks below pass. A pre-existing failure is not a passing gate. Record failed, skipped and unavailable checks as such.

## Verification contract

### Required commands

Choose the checks from what changed:

- **Documentation only:** Markdown that `scripts/ci/changes.mjs` classes as prose. Run the [documentation checks](#documentation-checks). If a document is input to a tool, verify that consumer too.
- **Application changes:** everything else. Use focused checks while editing. The final candidate runs `npm run format`, `npm run gate` and `npm run build`.

A passing [CI](../ci.md) run for the exact commit is the same evidence as a local run, so do not repeat the full sequence locally just to push.

Database changes also need the [isolated database checks](#isolated-database-checks). Changed user journeys also need [flow evidence](#computer-use-flow-evidence).

### Verification after a fix

Select reruns from the diff since the tested candidate. A rebase alone is not a reason to repeat everything. Bind reused evidence to the revision it ran on; never relabel old evidence as a fresh run.

### Documentation checks

Format only touched Markdown with `npm exec prettier -- --ignore-path /dev/null --write <files>`, then run `npm run check:docs`. Review the instructions' consumers. Do not add tests that match prose.

### Recording evidence

Record what you verified in the PR body: the candidate revision, the checks and their results, and what you drove and saw. Visible UI changes carry screenshots. Raw captures stay in ignored local scratch space and are never committed or uploaded. Use synthetic values, and never publish credentials or token-bearing URLs. Preserve guards, scan paths and budgets: no bypasses, allowlists, inflated thresholds or reduced scan coverage.

#### Reviewable diff

Before requesting review, count all added, modified and deleted files against the PR base and compare with the review tool's limits. Split oversized work into cohesive PRs without shrinking acceptance. A skipped or partial review is not a clean review of the full candidate.

### Computer-use flow evidence

For changed user journeys, drive the affected flows with [verify-trooptotask](../../.agents/skills/verify-trooptotask/SKILL.md). Derive expected results from the requirement, not from what the app does. Keep baseline and final observations distinct. Record role, scope, steps, and expected and observed results, including denied and error states, keyboard and focus behavior, and persistence after reload where relevant.

Direct API and SQL checks prove their own boundaries; they do not replace visible interaction. If a path is unreachable, record the attempt and the blocker. Documentation-only changes need no invented journeys.

### Isolated database checks

Database changes need fresh migration replay, upgrade from the existing chain, and the SQL contract and RLS checks. `scripts/ci/database.py` runs them in a disposable stack. Make sure `supabase test db` resolves to a disposable stack, never existing local data.

Verify allowed and denied Organization, Group and privilege cases, effective functions, grants, triggers and foreign keys, and retained row identities and values before and after upgrade. Clean up only what the check created. An unavailable database check blocks database acceptance; it never passes.

A completed schema change that needs a remote migration must be called out to Robert before merge. Never run it as part of verification.

### Reproducible performance evidence

Make no measured performance claim unless Robert asks for a measurement. Review any change on a measured journey's path against the [regression budgets](#regression-budgets) by reading what it does to request count, rows read, payload and repeated work, and name a likely regression in the PR.

When a measurement is requested, record before and after revisions, production build and start commands, hardware, runtime and browser versions, fixture sizes and roles, the exact journey, cache state, warm-up, repetitions, units and the result distribution. Use identical workloads and environments. Measure server, network, payload, transferred JavaScript, main-thread work, request counts and interaction latency separately where relevant. Missing timings stay **not measured**. Fewer files, a framework change or a raised budget is not performance evidence.

#### Regression budgets

Budgets apply to an Organization of 400 active People. Each journey is timed to its visible result as a warm median on a production build with no network latency, for an Organization-wide actor and a Group-scoped actor. The default rule: a **feedback** interaction that redraws data already on the page is bounded at 200 ms useful or 1000 ms settled; a **load or result** that needs a server round trip or produces a file is bounded at 1000 ms useful or settled. A journey listed below uses its own budget. Never raise a budget to pass.

| Journey at large                         | Budget (ms)     |
| ---------------------------------------- | --------------- |
| Calendar initial, warm and cold settled  | ≤ 1000          |
| Calendar status-day report, current year | ≤ 1000          |
| Calendar assignment save, confirmed      | ≤ 1000          |
| Calendar range, Month paging and search  | default rule    |
| Personnel list, warm useful / settled    | ≤ 200 / ≤ 400   |
| Personnel list, cold settled             | ≤ 400           |
| Person detail open, useful               | ≤ 150           |
| Person detail edit, settled              | ≤ 450           |
| Personnel edit; import of 100 rows       | ≤ 300           |
| Personnel filter                         | ≤ 200           |
| Dashboard, warm useful / cold settled    | ≤ 1000 / ≤ 2000 |
| Critical Tasks and Training reports      | ≤ 1000 settled  |
| Briefing detail open; Training workbook  | ≤ 1000          |
| Organization data export (28.8 MB)       | ≤ 5000          |
| Members list; platform user directory    | ≤ 1000          |
| Organization switch; sidebar navigation  | default rule    |

Request and payload rules at large, where a regression is visible in review without a measurement:

- **Request path.** Identity, admission, `organizations` and membership statements take a few milliseconds of database time per page load.
- **Row visibility.** A new SELECT policy or read-model function on Training, Critical Tasks, availability or assignment tables decides visibility once per statement through `member_access_private.viewable_personnel(lane)` or `calendar_private.viewable_assignees()`, never with a definer function per scanned row.
- **Calendar.** A cold visit loads the workspace once. Availability is read for the shown days only, and a range change sends one read with one availability and one assignment page. The large wide first document is about 1.00 MB. Search sends no request.
- **Personnel.** One roster read per workspace load. Detail open does not run the Personnel workspace layout, and a Personnel mutation refreshes only the loads that own its data.
- **Reports.** The Critical Tasks report reads outside the workspace stream; its large wide document is about 364 kB.
- **Paged reads.** Every `OFFSET` reader orders by a unique key.

## When behavior, architecture or authorization changes

- Meaningful tests protect the changed behavior.
- Update [Architecture](ARCHITECTURE.md) when the default architectural path changes, [Authorization and provider boundaries](AUTHORIZATION_AND_PROVIDER_BOUNDARIES.md) when authorization or provider ownership changes, and [CONTEXT.md](../../CONTEXT.md#language) when canonical terms change.
- Add an ADR only as the [ADR index](ADR_INDEX.md) allows.
- A user-visible feature or workflow change puts a proposed What's New entry in the PR body. Robert publishes it from Admin, Announcements, What's New.
- Call out any remote migration, hosted configuration or deployment follow-up.
