---
name: verify-trooptotask
description:
  'Drive the TroopToTask web UI in an owned synthetic browser and Supabase session to prove user journeys still work:
  workflows, visible UI and CRUD persistence. Use to verify a change against the maintained feature map, for
  screenshots, and for observable persistence checks.'
---

# Verify TroopToTask

This skill proves that a change has not broken what a user does. It drives the production build through the visible UI,
the way a member would, and reads back what the app saved. `npm run --silent verify:app -- --help` documents the
launcher.

A run has five steps:

1. **Plan.** Choose the recipes the change can affect.
2. **Launch.** Start an owned worker and confirm it with `doctor`.
3. **Drive.** Follow each chosen recipe's sub-features, before and after the change when behavior changed.
4. **Evidence.** Save what you saw.
5. **Cleanup.** Restore controls, remove helper rows and stop the worker.

Tell a product regression apart from recipe or control drift. Update a recipe in the same change as the behavior it
describes. Use [maintain-trooptotask-verification](../maintain-trooptotask-verification/SKILL.md) only for requested full-map
upkeep.

## Plan

Run `npm run --silent verify:app -- plan` before launching a worker. The offline JSON plan uses the branch diff
against `main`, including local changes. Use `--base REF` for another base or pass repository paths to plan a fix
before editing. An area or recipe name alone selects journeys without a diff.

- `PASS` means planning succeeded. Run the commands in `checks`. Each gives its reasons and lists linked tests where
  available. Always run `npm run gate` and `npm run build`. Review `manual` for gaps. A missing link cannot rule out
  a journey, invariant or persistence change.
- `database` predicts PR CI selection for those files. A null value means selection is unknown. CI runs the full
  database job when selected. For a contract dependency alone, the local plan recommends `npm run test:db`, which
  skips SQL tests. Use the [isolated database checks](../../../docs/architecture/DEFINITION_OF_DONE.md#isolated-database-checks)
  for migration and SQL changes.
- In each recipe, `scenarios` and `roles` map sub-feature IDs and explicit actor commands to recipe line numbers.
  Read `steps` for other roles, preconditions and expected observations. Choose the affected scenarios from the diff
  and the requirement. Follow `evidence` for what to record.

- `unclaimed` lists files no recipe maps, such as migrations and deploy configuration. Read each one and decide which
  journey it can change. A user-facing source file there is a map gap; add it to the right recipe's `covers`.
- A file under `src/lib/server` or `src/lib/utils` that dozens of recipes import selects all of them. Narrow by what the
  change touched and say which recipes you skipped and why.

To start from a sanitized Platform Errors report instead of a diff, run
`npm run --silent verify:app -- reproduce REPORT.json`; see
[Reproducing a reported failure](features/platform-errors.md#reproducing-a-reported-failure).

The [feature entry contract](features/README.md#feature-entry-contract) defines recipe frontmatter.

## Launch

Set `WORKER=1`, or `WORKER=2` for a second independent session, and pass `--worker "$WORKER"` to every command. The
launcher accepts only workers 1 and 2. Worker state is kept per checkout, so worker 1 in one worktree has its own
provider and ports and cannot collide with worker 1 in another worktree. Run
`npm run --silent verify:app -- launch --worker "$WORKER"`, then require `doctor` to return `PASS` before driving.
Never double-drive a worker. Never attach to the maintenance database, a personal browser profile or a remote provider.

For date boundaries, launch with `--browser-timezone` and follow the
[viewer-day checks](features/README.md#viewer-day-checks). For passkey journeys, launch without `--passkeys` and follow
the [passkey step](features/identity-recovery-security.md#driving-it-with-verifyapp), which checks that nothing shows and
then restarts with it.

## Doctor

Run `doctor` again whenever the page, provider or build looks wrong.

## Drive

Sign in, then act on named controls. Run the helper from the repository root:

```bash
npm run --silent verify:app -- login manager --worker "$WORKER"   # isolated signed-in context; returns page and Organization IDs
V="node .agents/skills/verify-trooptotask/helpers/control.mjs --worker $WORKER"
$V actor manager calendar                               # sign in and open a destination directly
$V click 2 button "A-Z"
$V fill 2 searchbox "Search by name, rank, MOS, role, or group" "Baker"
npm run --silent verify:app -- tool take_snapshot '{"pageId":2}' --text --worker "$WORKER"
```

Use the page ID this run returned. Keep the loop short:

- Prefer `$V click` and `$V fill`. Each takes its own snapshot, so a step needs no separate snapshot call.
- Chain the steps of one sub-feature in one shell command with `&&`, and take a snapshot only when you need to look.
- Take a screenshot only for a visual check or for evidence.
- For a control without a unique accessible name, take a snapshot and use native `tool click` or `tool fill` with its
  UID. UIDs change after navigation and dialog updates.
- The default `take_snapshot` drops listbox options, because they are neither focusable nor controls. Chrome's
  accessibility tree still has them. Pass `"verbose":true` to see them, or type the option text into the combobox and
  press Enter.
- Navigating quickly through `/auth/*` and some routes can trip the rate limit (`Too many requests`). Wait a minute
  before retrying.

Recipes name the `actor` flags they need. `ACTOR_FLAGS` in
[provider-session.mjs](../../../scripts/verification/provider-session.mjs) lists them.

With several pages, use returned page IDs, not tab order, and `tool select_page` before interacting, or clicks can do
nothing. An `actor` page may open about 500 px wide; `resize_page` to 1280x800 before a 1280 capture, or the toolbar
folds into `More`. Actor output includes a nonsecret `browserContext`; pass it to native `new_page` with the owned URL
for a second tab with the same session.

Evaluation may read rendered results and authenticated responses. It must not call application handlers.

All owned contexts share 127.0.0.1 and its limits. Form sign-ins, sign-outs and `/auth/confirm` Continue spend the
app's `/auth/*` limit; plain `actor` and `login` do not. When the limit runs out, `actor --form` times out in
`wait_for` while doctor passes. Open at most about six signed-in contexts per minute; beyond that, doctor reports
`APP_ENDPOINT_UNAVAILABLE`.

Reload with `navigate_page` after `$V seed`, a `rows`-verified provider change, a grant change or another session's
write before reading the result. Arrival alone does not prove a streamed workspace loaded or that access is allowed;
inspect the controls, the data and the request or provider results. See
[workspace reuse](features/README.md#workspace-reuse) for load observations.

## Evidence

Save proof under `.verification/evidence/verify-trooptotask/<run-name>/`, outside the disposable worker. Create the run
directory first.

```bash
npm run --silent verify:app -- tool take_snapshot '{"pageId":2}' --text --save .verification/evidence/verify-trooptotask/example/after.txt --worker "$WORKER"
npm run --silent verify:app -- tool take_screenshot '{"pageId":2,"filePath":".verification/evidence/verify-trooptotask/example/after.png"}' --worker "$WORKER"
```

Use the [native recording controls](features/shared-ui.md#native-recording) for video.

- For a changed behavior, capture the state before, the action and the state after. For saved data, add a second read
  after reload and use `$V rows` for exact persistence or absence.
- For a denied write, capture the request status and the unchanged rows. A hidden or disabled control does not prove
  server authorization.
- Preserve downloaded workbooks and inspect their contents.
- Mark each attempted path **live-verified**, **failed**, **unreachable** or **source-mapped**. For unreachable, name
  the route attempted and the missing prerequisite. Old receipts and happy paths do not verify difficult cases.

Keep scratch notes of the candidate digest, origin, browser version, role, Organization, action, and expected and
observed results. Report them as [recording evidence](../../../docs/architecture/DEFINITION_OF_DONE.md#recording-evidence)
describes.

## Performance

`performance` times how long a member waits for useful content and for their first click to work. It is advisory:
it has no threshold and never gates a change. Each scenario names its start action, the usable content it waits for and
a read-only click that confirms the page responds.

| Scenario          | Start action                                                                    | Usable when                                                               | Readiness click                          |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------- |
| `dashboard`       | Open the Dashboard as a new document from `about:blank`                         | The eyebrow shows the Personnel count and no band is busy or loading      | Quick add `Status` opens its dialog      |
| `calendar-month`  | `Previous month` from a fresh Calendar on the current month, in Month view      | The previous month's title and day cells show, with no range read loading | A Person's day cell opens its dialog     |
| `training-matrix` | `Training` in the sidebar from a settled Dashboard (on a phone, in the tab bar) | Person rows show and no region is busy or loading                         | A Person's name opens their record sheet |

```bash
npm run --silent verify:app -- performance dashboard --samples 8 --worker "$WORKER"
npm run --silent verify:app -- performance dashboard --baseline main --samples 8 --worker "$WORKER"
```

A visible skeleton, a pending placeholder, a streamed shell or a `Loading` status never counts as usable. The readiness
click counts only when a dialog with the expected title shows with no skeleton or `Loading` status of its own. The title
is `Add status` for the Dashboard, `Set Personnel Status` for the Calendar and `Training record` for Training. Sign-in,
setup navigation and the baseline build run before the timer starts. Each arm runs one discarded warm-up, which also
absorbs first-visit prompts. A sample fails when an error shows before readiness, or when either end state comes later
than `--timeout` after the start action. Any failed measured sample makes the run `INCONCLUSIVE`. A 429 from the app's
rate limit is recorded as a failed attempt, and the sample is retried after `Retry-After`.

- **Conditions.** The report records the actor (`--actor`, default `orgOwner`), Organization A's row counts, the
  viewport (`--viewport`, default `1280x800`), both time zones, the cache state and the browser. `--cache warm` keeps
  the HTTP cache after the warm-up, and `--cache cold` disables it. For volume, run `$V seed bulk-501` first and
  `$V clean-seeds` after.
- **Comparison.** `--baseline REF` builds that commit beside the candidate on this worker, against the same provider
  data and browser. The sign-in's local storage is copied to the baseline origin, so neither arm shows What's New.
  Samples alternate baseline, candidate, candidate, baseline. The report gives each arm's revision,
  sample count, median, quartiles, range and failures, and calls a difference only when the interquartile ranges
  separate. First run the candidate alone a few times to see its normal spread. A warning says when the database or
  packages differ from `REF`, because the baseline uses the candidate's.
- **Evidence.** Each sample lists the browser requests in start order (status, bytes, cache) and the provider reads
  the app server made, each tied to the app request that made it. It also records long tasks and main-thread script,
  layout and style time. A repeat is a `retry` after a failure, `concurrent` while the same read is open, or
  `sequential` after it succeeded, which may be a deliberate refresh. Server repeats count only inside one app request.
  `--trace` adds one Chrome trace per arm from an extra sample outside the statistics. Explain a claimed change with
  these requests or the trace.
- **Known delay.** `--delay calendar-range=600` holds matching browser requests for 600 ms, and the report marks them
  `delayed`. Use it to show that a request is on the waiting path, or that the report catches a slowdown.
- **Limits.** WebSocket traffic, and server work outside `fetch` to the provider, are not captured. A metric the
  browser cannot supply reads `null`. Harness reaction time between usable content and the click is reported as
  `reactionMs`, and it is included in the time to readiness.

Results land in `.verification/evidence/performance/<time>-<scenario>/`: `summary.json` is the compact report and
`samples.json` holds every sample. Addresses there are redacted, but review them before sharing. A trace is a raw
capture. Keep it in that ignored folder, and never commit or upload it.

## Cleanup

1. Restore armed `network`, `feedback`, `export`, `busy`, `fault` and `server-source` controls and temporary Calendar
   grants.
2. Run `$V clean-seeds`, which removes only helper-created rows. Remove UI-created rows through the UI and read back
   their absence. Restore edited fields under the same ID.
3. After a seeded deletion or federal-holiday reset, `restart` this worker before relying on the original rows, then
   rerun `doctor` and `$V fixture`.
4. Run `npm run --silent verify:app -- cleanup --worker "$WORKER"`, after failed attempts too.
5. Review the proof under `.verification/evidence/verify-trooptotask/` before sharing it.

## Helpers

The [control helper](helpers/control.mjs) acts only on the named worker and its disposable provider. Each recipe names
the helper commands, seeds and controls it uses; `control.mjs` defines their arguments.

- Compare `$V rows` readback with fixture IDs and submitted values.
- Arm one `network` control at a time, on the actual page.
- Arm `feedback` right before the action, save its state before a reload, and attribute messages to that action.
- Use `pointer` only for pointer-only targets such as Calendar resize grips.

Run state-changing helpers serially on one worker and restore each control between cases. Helpers supply no journey or
verdict. Drive visible controls and record what you observe.
