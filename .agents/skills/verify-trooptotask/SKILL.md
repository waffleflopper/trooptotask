---
name: verify-trooptotask
description:
  'Drive the TroopToTask web UI in an owned synthetic browser and Supabase session to prove user journeys still work:
  workflows, visible UI and CRUD persistence. Use to verify a change against the maintained feature map, for
  screenshots, and for observable persistence checks.'
---

# Verify TroopToTask

This skill proves that a change has not broken what a user does. It drives the production build through the visible
SvelteKit UI, the way a member would, and reads back what the app saved. `verify:app` owns a disposable local Supabase
project, synthetic accounts, an app copy and a private Chromium profile. Run every command from the repository root.

A run has five steps:

1. **Plan.** Choose the recipes the change can affect.
2. **Launch.** Start an owned worker and confirm it with `doctor`.
3. **Drive.** Follow each chosen recipe's sub-features, before and after the change when behavior changed.
4. **Evidence.** Save what you saw.
5. **Cleanup.** Restore controls, remove helper rows and stop the worker.

Tell a product regression apart from recipe or control drift. Update a recipe in the same change as the behavior it
describes. Use [maintain-verification-skill](../maintain-verification-skill/SKILL.md) only for requested full-map
upkeep.

## Plan

```bash
npm run --silent verify:app -- plan                       # the branch's changes since its merge base with main
npm run --silent verify:app -- plan calendar              # every recipe in an area
npm run --silent verify:app -- plan bulk-status sign-in   # named recipes or recipe prefixes
npm run --silent verify:app -- plan src/features/calendar/components/BulkBar.svelte
```

`plan` needs no worker and answers in well under a second. Each recipe it returns carries a `because` list of the
changed files that selected it. An edited recipe selects itself. A source file no recipe covers is also traced to the
nearest claimed files that import it, shown as `FILE via IMPORTER`. Drive the sub-features those files affect, not the
whole recipe.

- `notUserFacing` lists tests, doubles, type declarations, docs and tooling. They need no journey.
- `unclaimed` lists files no recipe maps, such as migrations and deploy configuration. Read each one and decide which
  journey it can change. A user-facing source file there is a map gap; add it to the right recipe's `covers`.
- A file under `src/lib/server` or `src/lib/utils` that dozens of recipes import selects all of them. Narrow by what the
  change touched and say which recipes you skipped and why.
- An unknown area name returns `BLOCKED` with the list of areas.

Every recipe declares its area and the files it exercises in its frontmatter. The
[feature entry contract](features/README.md#feature-entry-contract) defines the fields.

## Launch

```bash
npm run --silent verify:app -- info
npm run --silent verify:app -- launch
npm run --silent verify:app -- doctor
```

`info` checks prerequisites without starting anything. `launch` copies the checkout, starts a fresh provider with
fixtures, builds and serves the app and opens the browser. It takes about a minute and returns the owned origin and
candidate digest. Require `doctor` to return `PASS` before driving. Launch needs local Docker, the Supabase CLI, Node 24
and Chromium 149 or newer. If no compatible Chromium is found, run `npm run --silent verify:app -- setup`. A missing
prerequisite blocks launch; the run never borrows another app or database.

Worker `1` is the default. `export VERIFY_WORKER=2`, or `--worker 2` on each command, selects a second independent
session with its own ports, provider, app and browser. If a worker is occupied, use `doctor` or `cleanup`; never
double-drive it. Never attach to the maintenance database, a personal browser profile or a remote provider.

The owned app always runs with `TZ=UTC`, like production. The browser runs in the host zone unless `launch` names one
with `--browser-timezone <IANA>`. A bare `restart` keeps the previous browser zone. `doctor` reports `appTimeZone` and
`browserTimeZone`. Follow the [viewer-day checks](features/README.md#viewer-day-checks) for date boundaries.

## Doctor

Run `npm run --silent verify:app -- doctor` first, and again whenever the page, provider or build looks wrong. It checks
ownership, the app, the provider and that the served app still matches the checkout.

After you edit app source, every command answers `STALE_CANDIDATE` with the changed paths until you pick one:

- `npm run --silent verify:app -- rebuild` rebuilds and serves the checkout on the same origin in about 20 seconds. It
  keeps provider data, open pages and sign-ins, reloads every open app page onto the new build, and restores any armed `server-source`, `mail` or `fault` control. It
  refuses a change to `supabase/` or to the running harness under `scripts/verification/` with `RESTART_REQUIRED`. A
  failed rebuild leaves nothing served; fix the cause and run `rebuild` again. A page that does not reload answers
  `PAGE_RELOAD`; every drive command answers it too until `rebuild` retries the reloads and they succeed.
- `npm run --silent verify:app -- restart` stops the worker and launches it again with fresh data.

Recipe and skill Markdown, `.agents/` helpers and `.env` files are not part of the candidate. Editing them never makes
the worker stale.

Select reruns under [verification after a fix](../../../docs/architecture/DEFINITION_OF_DONE.md#verification-after-a-fix).
A rebuild or a new digest alone does not require repeating passing recipes. A blocked doctor stops that worker until its
cause is resolved. `LAUNCH_PENDING` means startup is still running; wait for launch and read the worker's
`supervisor.log`.

## Drive

Sign in, then act on named controls:

```bash
npm run --silent verify:app -- login manager            # isolated signed-in context; returns page and Organization IDs
V="node .agents/skills/verify-trooptotask/helpers/control.mjs --worker 1"
$V actor manager calendar                               # sign in and open a destination directly
$V click 2 button "A-Z"                                 # fresh snapshot, one exact role and name match, click
$V fill 2 searchbox "Search by name, rank, MOS, role, or group" "Baker"
npm run --silent verify:app -- tool take_snapshot '{"pageId":2}' --text
```

Page ID `2` is illustrative; use the ID this run returned. Keep the loop short:

- Prefer `$V click` and `$V fill`. Each takes its own fresh snapshot and acts on one exact accessible role and name, so
  a step needs no separate snapshot call. A missing or ambiguous match stops without acting.
- Chain the steps of one sub-feature in one shell command with `&&`, and take a snapshot only when you need to look.
- Take a screenshot only for a visual check or for evidence.
- For a control without a unique accessible name, take a snapshot and use native `tool click` or `tool fill` with its
  UID. UIDs change after navigation and dialog updates.

`login` lands on Personnel. `actor ROLE DESTINATION` opens a destination such as `calendar` or `training` directly. Both
create a genuine provider session from private synthetic credentials and set the app's httpOnly cookie, without an app
`/auth/` request. They print no password. Accounts with a verified authenticator still stop at `/auth/mfa-verify`,
except the platform operator `platformReviewer`, whose session is completed at aal2. `--aal1` keeps it at the code page,
and `--stale-mfa` back-dates the verification past the 10 minutes a suspension accepts. `actor --form ROLE DESTINATION`
submits the visible sign-in form instead, for form, `auth.login_success` audit or `/auth/` limiter proof. Actor and login
contexts start with What's New dismissed; use `actor --show-whats-new ROLE home` for its
[dialog recipe](features/shell-preferences.md#whats-new-fixture-state).

With several pages, use returned page IDs, not tab order, and `tool select_page` before interacting, or clicks can do
nothing. An `actor` page may open about 500 px wide; `resize_page` to 1280x800 before a 1280 capture, or the toolbar
folds into `More`. Actor output includes a nonsecret `browserContext`; pass it to native `new_page` with the owned URL
for a second tab with the same session.

`tools` lists native schemas for click, fill, press_key, navigate_page, wait_for, take_snapshot, take_screenshot,
network, console and evaluate_script. `upload_file` takes `filePaths`, for example
`{"pageId":2,"uid":"UID","filePaths":["/abs/file.csv"]}`. Evaluation may read rendered results and authenticated
responses. It must not call application handlers.

All owned contexts share 127.0.0.1 and its limits. The app allows 10 `/auth/*` POSTs per 15 minutes, spent by form
sign-ins, sign-outs and `/auth/confirm` Continue, but not by plain `actor` or `login`. Exhaustion shows
`Too many requests. Please wait and try again.`, and `actor --form` times out in `wait_for` after 20 seconds while
doctor passes. Each signed-in context also costs about nine of the 60 other requests per minute, so open at most about
six contexts per minute; beyond that, doctor reports `APP_ENDPOINT_UNAVAILABLE`.

Reload with `navigate_page` after `$V seed`, a `rows`-verified provider change, a grant change or another session's
write before reading the result. Arrival alone does not prove a streamed workspace loaded or that access is allowed;
inspect the controls, the data and the request or provider results. See
[workspace reuse](features/README.md#workspace-reuse) for load observations.

## Evidence

Save proof under `.verification/evidence/verify-trooptotask/<run-name>/`, outside the disposable worker. Create the run
directory first.

```bash
npm run --silent verify:app -- tool take_snapshot '{"pageId":2}' --text --save .verification/evidence/verify-trooptotask/example/after.txt
npm run --silent verify:app -- tool take_screenshot '{"pageId":2,"filePath":".verification/evidence/verify-trooptotask/example/after.png"}'
```

`--save PATH` writes the printed output beneath `.verification/evidence/`; invalid destinations fail before the tool
runs. Use the [native recording controls](features/shared-ui.md#native-recording) for video.

- For a changed behavior, capture the state before, the action and the state after. For saved data, add a second read
  after reload and use `$V rows` for exact persistence or absence.
- For a denied write, capture the request status and the unchanged rows. A hidden or disabled control does not prove
  server authorization.
- Preserve downloaded workbooks and inspect their contents.
- Mark each attempted path **live-verified**, **failed**, **unreachable** or **source-mapped**. For unreachable, name
  the route attempted and the missing prerequisite. Old receipts and happy paths do not verify difficult cases.

Keep scratch notes with the feature, candidate digest, origin, browser version, role, Organization, action, and the
expected and observed results. Put the results and screenshots of visible changes in the PR body. Raw captures stay in
ignored local scratch and are never committed or uploaded.

## Cleanup

1. Restore armed `network`, `feedback`, `export`, `busy`, `fault` and `server-source` controls and temporary Calendar
   grants.
2. Run `$V clean-seeds`, which removes only helper-created rows. Remove UI-created rows through the UI and read back
   their absence. Restore edited fields under the same ID.
3. After a seeded deletion or federal-holiday reset, `restart` this worker before relying on the original rows, then
   rerun `doctor` and `$V fixture`.
4. Run `npm run --silent verify:app -- cleanup` for the worker you launched, after failed attempts too. It stops only
   owned processes and the owned provider.
5. Confirm the proof remains under `.verification/evidence/verify-trooptotask/` and review it before sharing.

## Helpers

`npm run --silent verify:app -- --help` documents the launcher. The [control helper](helpers/control.mjs) talks only to
the named worker's supervisor and disposable provider. Run it from the repository root:

```bash
V="node .agents/skills/verify-trooptotask/helpers/control.mjs --worker 1"
$V fixture                      # public synthetic IDs and dates; no credentials
$V rows TABLE orgA|orgB [id|name|title|note|personnel_id|user_id|type VALUE]
$V seed NAME                    # named temporary fixtures; recipes name them
$V clean-seeds                  # only rows this helper created
$V network arm|state|release|restore PAGE ...
$V feedback arm|state|restore PAGE
$V busy arm|state|restore PAGE
$V export arm|state|save|restore PAGE ...
$V fault arm NAME [ORDINAL] | state | restore
$V pointer drag|touch PAGE EXACT_URL FROM TO [STEPS]
$V workbook FILE [SHEET]
```

- `rows` reads only allowlisted synthetic tables. Compare fixture IDs and submitted values.
- `seed` journals IDs before inserting, so `clean-seeds` recovers interrupted inserts.
- `network` matches only allowlisted Organization A endpoints, records statuses and lasts until restore. Arm one at a
  time on the actual page. `restore` also releases a stuck response; after a reload the hook is already gone and it
  reports `restored:false`.
- `feedback` observes rendered Sonner success and error messages without changing app data, timing or handlers. It keeps
  up to twenty distinct type and text pairs, including new and changed toasts but not ones already shown when armed.
  Arm it right before the action, save state before a reload, and attribute messages to that action.
- `busy` observes distinct submit-button labels, `disabled` and `aria-busy` in the same way.
- `export arm` captures the next workbook Blob, `state` reports its size, MIME type and filename, and `save` writes
  `.xlsx`, `.pdf` or `.json` only beneath the evidence directory.
- `fault arm NAME [ORDINAL]` returns one synthetic PostgREST 503 on the Nth matching provider write, then passes later
  writes. A fault may narrow by exact query and top-level body values. Arm several names to fail a write and its
  cleanup. A receipt reports ordinal, match count, phase, method and path, never a body.
- `pointer drag` presses the unique `FROM` element's centre, moves to `TO` in 10 steps by default and releases, with
  trusted input. `pointer touch` sends touch input; the same selector twice is a tap. Use them only for pointer-only
  targets such as Calendar resize grips. They reject page and URL disagreement, zero or multiple matches and
  off-viewport targets.
- `workbook` reads the `Status Days` sheet by default.

Run state-changing helpers serially on one worker. Worker cleanup clears armed mail and faults; `server-source restore`
does not, so restore each control between cases. Helpers supply no journey or verdict. Drive visible controls and record
what you observe. Each recipe documents its own actors, seeds and controls.
