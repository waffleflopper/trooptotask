---
area: dashboard
covers:
  - src/routes/org/[orgId]/(dashboard)/**
  - src/routes/org/[orgId]/api/dashboard/**
  - src/features/dashboard/**
  - src/routes/org/[orgId]/api/onboarding/start-options/+server.ts
  - src/lib/components/patterns/readiness-items/**
---

# Dashboard composition and freshness

The Organization Dashboard composes authorized Personnel, Calendar, Training, Critical Tasks, Onboarding and Rating
facts. A source's permission remains independent; active scoped Personnel supply strength, while the Rating due
projection omits archived People's evaluations (the stored rows remain). The shell must remain usable while the
workspace/summary load, and old responses must never restore another Organization's facts.

## Sub-features

- `strength-band`: Bottom line, the 14-day forecast with its floor line and flagged duty days, and the by-group strip,
  all from one per-day status index over the loaded window. Steps are under [Strength band](#strength-band).
- `quick-add`: Status, Training record, Start onboarding and Tasking beside the title open the Calendar, Training,
  Onboarding and Create tasking dialogs, and each save shows on the Dashboard without a reload. Steps are under
  [Quick add](#quick-add).
- `needs-you-actions`: Update status, Record class, Fill and Award started act on a Needs you row in place, and a saved
  row leaves the queue. Check off opens Onboarding at the packet. Steps are under [Actions](#actions).
- `tasking-attention`: with Events & Taskings on, active Taskings join Needs you as Overdue, Blocked and Short rows,
  plus Conflict rows for visible picked People. Overdue offers `Mark done`, Blocked `Unblock`, Short `Pick N` and
  Conflict `Swap`. On-track work due within seven days comes in `attention.onTrack` in the same request and On duty
  lists it under `Taskings due · 7 days · on track`. The source loads after the page with its own pending row and
  `Try again`, and a failure leaves every other row. Steps are in [Events & Taskings](events-taskings.md#dashboard).
- `administration-attention`: for owners and admins only, Needs you also lists one `Approval` row per request kind
  (`N archive requests to review` and `N deletion requests to review`, with `Oldest from <date>`), one `Not delivered`
  row per unexpired pending invitation whose latest email failed, and one `Expiring` row per unexpired pending
  invitation with 72 hours or less left that is not already a `Not delivered` row. Each is a link, to Approvals or to
  Members. The source loads after the page with its own pending row and `Try again`. Steps are under
  [Administration](#administration).
- `forecast-lane`: with Events & Taskings on, the forecast's `Events and suspenses` lane draws Events as spans
  (filled with work in scope, outlined for awareness, struck through when cancelled) and suspenses as diamonds, each
  opening its detail, from the same read with its own skeleton and `Try again`. Steps are in
  [Forecast lane](events-taskings.md#forecast-lane).
- `combined-overview`: current strength, availability, Person/Group assignments, Training attention/readiness, Critical
  Tasks readiness, evaluations, Onboarding and nearest ETS/DEROS use independently known source facts. Steps for the
  Readiness row are under [Readiness row](#readiness-row).
- `source-admission`: full, Alpha-only, empty-Group and no-lane members have different authorized projections; an
  ordinary foreign member cannot read A.
- `readiness-data`: the Critical Tasks summary is authorized and scoped, and the Critical tasks column renders it. A
  member without Critical Tasks access gets neither the column nor the read. Inspect the ordinary page response
  separately from the visible column.
- `reload-and-consumers`: counts persist after reload and navigation to source pages; hydration cannot corrupt the
  source workspaces.
- `navigation-recovery`: an exact A Dashboard navigation fails once, remains recoverable, and a delayed A navigation
  cannot overwrite B.
- `owner-prompts`: Dashboard can open the owner's setup invitation or new-feature dialog. Deferral and reload checks are
  under [Setup entry and prompts](organization-setup.md#setup-entry-and-prompts).
- `feature-states`: a feature that is off contributes nothing and its sources are not read; a feature that is on but not
  set up is hidden for everyone and gives owners and admins a dismissible hint. Steps are under
  [Features off or not set up](#features-off-or-not-set-up).
- `deferred-state`: first-paint shell, workspace/summary pending, rejection and scope replacement. Whole-navigation
  holds do not prove individual server-source delay or failure.

After changing request composition, run the real Organization Dashboard route with Critical Tasks access and inspect its
settled summary as well as the visible Dashboard. Tests that mock the summary operation cannot prove the route selected
every required provider. The Dashboard must settle without its load-error alert.

## How to get to it (user POV)

Sign in, enter an Organization and choose **Dashboard** in its sidebar. The Organization breadcrumb also returns to this
Dashboard. Its source workspaces remain available through Calendar, Personnel, Evaluations, Training, Critical Tasks and Onboarding when
the member has the corresponding access. Use **Switch unit** to select another membership; it preserves the
current section, so choose Dashboard afterward when switching from Calendar.

## Helper controls

Dashboard verification uses the [combined Dashboard recipe](dashboard.md). `dashboardView`, `dashboardScoped`,
`dashboardEmpty`, `dashboardNone`, `dashboardSwitch` and `dashboardForeign` provide full-source, Alpha, empty,
absent-lane and A/B scope witnesses. `$V actor ROLE home` enters that Organization's Dashboard. `$V seed dashboard`
journals current-date source rows and returns their exact facts; `$V seed dashboard-overflow` journals seven Alpha
People and their leave entries so the Needs you fold and the `All N` lists appear; `clean-seeds` removes only those
rows. `network arm-fail|arm-hold|arm-observe PAGE dashboard-page` matches A's canonical Dashboard `__data.json`
navigation, leaving B and other routes untouched. It controls a whole navigation response, not an individual deferred
server source; record those proof limits separately.

Dashboard source proof uses the [Dashboard recipe](dashboard.md).
`server-source arm TABLE hold|fail|fail-hard [ORDINAL] [HOLD_MS]` controls one allowlisted GET, including the Calendar
snapshot's `availability_entries`, `special_days` and `daily_assignments` reads, to owned A in the verification app
process through a private Node preload; `state`, `release` and `restore` retain sanitized dispatch/status receipts.
Holds dispatch the real provider read, then delay its response; `fail` returns a marked synthetic PostgREST 503 before
dispatch (the SDK may retry); `fail-hard` returns one marked 500 to observe propagated source errors. B, writes, auth
and unrelated reads pass through. Restore before another arm or cleanup; finite deadlines and process cleanup release
waits. `dashboard-access dashboardView|dashboardSwitch alpha|no-training|no-critical-tasks|restore` journals and changes
only an owned A membership, with cleanup restoring original scope/grants. These are fixture controls, not ordinary
actor mutations or production outages.

## Driving it with verify:app

Run `$V seed dashboard` once on a fresh session and preserve its returned source rows/tag. It creates only journaled
synthetic rows; `clean-seeds` removes them. Existing fixed fixtures retain Able/Alpha, Baker/Bravo, Unassigned and
Foreign/B. The new Alpha Person has ETS in 30 days and DEROS in 60 days; the archived Alpha Person is excluded from
strength/losses and its saved evaluation is omitted from the due projection but stays stored. Record the fixture/browser
local date and timezone.

| Actor                    | Strength (present/total)          | Training requirements current                            | Evaluations past thru/thru in 30 days | Active packet                  |
| ------------------------ | --------------------------------- | -------------------------------------------------------- | ------------------------------------- | ------------------------------ |
| `dashboardView`, A       | 3/4, 75%, Baker out               | 2/5, 40%                                                 | 1/1, completed and archived excluded  | Able has 2/3 active steps, 67% |
| `dashboardScoped`, Alpha | 2/2, 100%, no Baker or Unassigned | 1/3, 33%                                                 | 1/0                                   | Same Able packet               |
| `dashboardEmpty`         | No-personnel note, settled        | `—` and `No Soldiers in scope.`                          | 0/0                                   | None                           |
| `dashboardNone`          | 0/0, no scoped record facts       | Training and Critical Tasks omitted, neither source read | 0/0                                   | None                           |
| `dashboardForeign`, B    | 1/1, 100%, Foreign only           | 0/1, 0%, Foreign Private Training missing                | 1/0                                   | None                           |

Run `$V actor trainingView home` before adding the extra currency records. With Training view and no Personnel
access, verify 40% on Dashboard and in Training reports for A. Reload Dashboard and confirm the same percentage
without exposing the Personnel roster.

Required Training applies to all four active Soldiers in A. Able is current, Baker expired, Unassigned due soon
(orange, still current) and Loss missing. Only Able owes Targeted Training and that record expired. Able therefore
contributes both a current and an expired requirement. Unassigned counts toward the unit total only.

1. **Combined native read.** Run `$V actor dashboardView home` and capture the page. Strength is 3/4 with Baker's
   Training status. Needs you lists eight rows, most urgent first. `NCOER for SPC Able, Synthetic` is Past thru, 5 days
   late; the archived Person's overdue evaluation and the completed and archived ones are absent. Expired rows name Able on
   Verification Targeted Training and Baker on Verification Required Training. Due soon names Unassigned on
   Verification Required Training, `in 20 days`, and links to Training. Each Calendar lane has an Unfilled row
   for 13 of the 14 forecast days, tomorrow first. Able's packet is Stalled with
   `Dashboard Paperwork · waiting 8 days · 2 of 3` and `day 9`. Leaving names the new Alpha Person's ETS in 30 days with
   no award started; the archived Person is absent. Each row's link opens its owning page at that record. Past thru opens
   that evaluation's editor. Expired opens Training Reports filtered to that type. Unfilled opens the Calendar at the
   month of its first open day, even when the Calendar was last left on another month. Stalled opens Onboarding with
   that packet open at its waiting step. Leaving opens that Person's data sheet. On duty names Able on Verification
   Staff Duty and Bravo on Verification Group Duty today, with tomorrow Open on both, and Coming and going lists Baker
   returning on the first day no saved status covers Baker; back-to-back statuses are one absence. The Readiness row
   reads as in [Readiness row](#readiness-row). Able's packet counts Orientation (saved complete) and Targeted Training
   (a seeded completion) but not Paperwork, so its Stalled row reads `2 of 3`. The retired completed step must not alter
   progress. Reload and read again.
2. **Separate response/readiness proof.** Preserve the ordinary authenticated Dashboard page-data response and compare
   its source IDs with the seed/readbacks. Check the Training summary's requirement totals against the table
   and the unfiltered Training report for the same scope and day. The summary omits raw statistics and Soldier status
   totals. Optional, exempt and inapplicable records contribute nothing to readiness, Expired or Due soon, even when
   the Person's own record shows an expiration.
   Critical Tasks has seven applicable Person/task
   cells (the general task for four People, the 68W task for three), with Able's one current completion, so readiness
   (rounded down) is 14%. Alpha has four applicable cells and one current, 25%. Rating entries carry the entry ID, rated
   Person ID, evaluation type, end date and workflow step, plus `ratedPersonName` (rank and name) only under
   `ratingScheme.readRosterReferences`, which Needs you uses to name and link an overdue evaluation; evaluator names and
   notes are absent. The Training summary's `expiredByType` lists each type with expired People, their IDs and the
   longest days late. This HTTP observation complements native counts; it does not prove a visible Critical Tasks widget
   or source-provider atomicity.
3. **Scope and denial.** Repeat the visible Dashboard and reload with each actor in the table. `dashboardView` lists
   Alpha and Bravo; `dashboardScoped` lists only Alpha, and none of its saved pins are returned. Its Needs you has six
   rows without Baker's Expired row or return, and its Group Duty lane counts today as unfilled because Bravo's
   assignment is outside its scope, as its Calendar does; `dashboardEmpty` lists no Group. Inspect the page data as well
   as the visible Group rows. For `dashboardForeign`, make an ordinary authenticated request to A's Dashboard and
   preserve its denied status/body; no A source facts may be disclosed. For `dashboardNone`, inspect the response as
   well as absence of UI facts. Do not accept a hidden control as server authorization proof.
4. **Source consumers and freshness.** From the combined A Dashboard, use the readiness column links and the other
   visible links to Calendar, Training, Personnel and Onboarding; inspect the same IDs/progress and return via
   Dashboard. Preserve meaningful keyboard navigation/focus for the controls actually used. The
   [Training](training-completions-reports.md), [Evaluations](evals-rating-scheme.md),
   [Personnel losses](personnel-records-lifecycle.md) and [Onboarding](onboarding-packets.md) recipes own their deeper
   source operations; reuse matching unchanged evidence explicitly. Do not duplicate those whole workflows for each
   Dashboard read.
5. **Navigation failure and retry.** With `dashboardSwitch` on A Calendar, run
   `$V network arm-fail PAGE dashboard-page`; choose the visible Dashboard link and save the matched request statuses and
   observed UI. If navigation recovers automatically, record that result; otherwise restore the hook and retry the
   visible link or reload. Restore the hook and reload in either case; a fresh native read must recover the A counts.
   This control replaces one exact A `__data.json` navigation response with synthetic 503; it proves client recovery,
   not a failed server source.
6. **Delayed navigation and Organization switch.** On A Calendar, arm `$V network arm-hold PAGE dashboard-page`, then
   choose Dashboard. Confirm the control matched and holds A's real navigation response. Use the visible Organization
   switcher to enter B before releasing A; capture B's facts, release/restore and confirm A never repopulates B. Reload
   B, return visibly to A and confirm each Organization's counts. If navigation or the page hook prevents that sequence,
   record the attempted path and limitation rather than crediting a different Calendar hold.
7. **Both warning windows and large counts.** First capture Training's lowest Group (Bravo at 0%) and the
   Strength band's `ALPHA 2/2` separately. Run `$V seed dashboard-currency` once. The 12 new required types in A
   add 48 requirements, with 23 expired (Able 12, Baker 11), one yellow (Loss at +45 days) and 24 missing.
   Confirm the following after reload and preserve the summary's Group counts and the IDs in `expiredByType` and
   `dueSoonByType` alongside the visible results.
   - A reads `5%` with 3 current, 25 missing and 25 expired. The note reads `2 requirements due soon across 2 Soldiers.`
     Both Loss and Unassigned appear in Needs you. Bravo remains lowest (0/13).
   - Alpha alone reads `7%` (2/27), with only Loss due soon and no Group comparison. Empty scope still shows
     `—` and `No Soldiers in scope.`
   - In B, Foreign Private Training is current and the new requirement expires in 45 days (yellow). Confirm
     `100%` (2/2) alongside `1 requirement due soon across 1 Soldier.`

8. **Independent server sources.** Before a visible Dashboard navigation from Calendar, arm
   `$V server-source arm TABLE hold 1 120000` for each of `personnel_onboardings`, `rating_scheme_entries`,
   `personnel_trainings`, `availability_entries`, `special_days`, `daily_assignments`, `personnel_ict_completions`, and
   `organizations`. The last source matches only A's loss window reads: the Dashboard's policy read, which also carries
   the strength floor, and the scalar `loss_warning_window_days` read. Preserve `server-source state`, the pending
   shell/widget snapshot, release and settling. Restore after every arm. For each source repeat with `fail-hard`,
   preserve the marked synthetic provider 500 and actual error/fallback UI, restore and use the visible **Retry
   Dashboard** button, or a reload where the page kept its bands, to prove recovery. A summary source
   (`personnel_trainings` or `personnel_ict_completions`) keeps every band and fails inside the Training and Critical
   tasks columns, as in [Page layout](#page-layout). Preserve the source error alert with usable surrounding navigation;
   a console exception or stuck skeleton is a failure. Availability/assignments may settle independently; an early
   rejection must not stop the server before streaming attaches its consumer. Eager workspace/summary sources may reject
   the workspace. The private preload matches only one owned A GET; B, auth and other reads pass through.
9. **Scope lifetime.** While A's Availability response is held, use the visible switcher to enter B Dashboard, then release
   A. B must retain its own facts. On an already-open A Dashboard, `$V dashboard-access dashboardSwitch alpha` changes
   only this synthetic membership's scope. Reload and require Alpha-only totals, then restore/reload and require A's
   original totals. Preserve membership readbacks before and after. For no-Training snapshot proof use
   `$V dashboard-access dashboardView no-training`, reload, inspect the saved packet progress and absent Training
   summary, then restore. The helper journals originals before changing access and `clean-seeds` restores interrupted
   Dashboard access changes.

10. **Overflow, fold, loading and error shell.** After `$V seed dashboard`, run `$V seed dashboard-overflow` as
    `dashboardView`. It adds seven Alpha People with seven availability entries starting today and four with ETS in 20,
    25, 30 and 35 days. Needs you then holds 12 rows and shows the top seven, then a fold row `+5 more` that names the
    other titles and offers `Show all 12`. Acknowledge one overflow Person's award with
    `$V artifact-http orgOwner orgA PERSON_ID POST award-tracking BODY_FILE` (see
    [Personnel records](personnel-records-lifecycle.md)) and reload for 11 rows, `+4 more` and `Show all 11`;
    acknowledge a second for 10 rows, `+3 more` and `Show all 10`; a third gives nine rows and no fold. `Show all` expands in place and moves focus to the first revealed
    row's link. Coming and going lists four of eight changes (seven returns and Baker's) with `All 8 changes`, which
    expands and moves focus to the fifth. Bottom line names all eight People out, so it has no toggle. Record both
    expanders' names, sizes, Tab, Enter and Space results and ring at 1280 light and 390 dark with the steps in
    [Dashboard and Training states](training-form-states.md#driving-it-with-verifyapp). The same recipe records the
    loading state (the header at once, then `Strength`, `Action` and `Readiness` regions with `aria-busy="true"` and
    skeletons while the workspace streams, then pending Training and Critical tasks columns while only the summary
    streams) and the shared `WorkspaceLoadError` (`Unable to load Dashboard` with `Retry Dashboard`) for a failed
    source. `clean-seeds` removes the cohort, availability before People, and a second `seed dashboard-overflow` is
    refused until it runs. Scope and denial results for the five actors are step 3 above.

11. **Shared Calendar stores.** Dashboard reconciles the Calendar availability and assignment stores only within its own
    range, two days before to fifteen days after the server's UTC day, so it covers the viewer's yesterday through two
    weeks out in any zone. As `calendarConfigure`, enter Calendar from Dashboard and add a status a month or more ahead so
    the store holds it, then return with `Today`. Add a status for Able today with
    `$V network arm-hold-dispatch PAGE availability`, arm `$V server-source arm availability_entries hold 1 120000` and
    leave with native `navigate_page` `back` to Dashboard. Require `server-source state` `held` with a provider `200` and the
    pending Dashboard, then `network release` (real `200`, `rows` shows the row) and `server-source release`. Bottom
    line's out list must name Able with that status. Re-enter Calendar and read Able's cell, then arm
    `network arm-hold PAGE calendar-range`, choose the far month and read its status while the range is held. Reload
    both pages and read again; remove the rows through the status dialog.

The Training snapshot is deliberately saved complete. With an authorized Training read, removing its seeded Targeted
Training completion must lower active progress from two of three steps to one, on the Dashboard's Stalled row (`1 of 3`)
and in the source pipeline, including after reload. Without Training authority, retain the saved completion snapshot.
Source inspection or a whole-navigation delay cannot establish independent live source failure.

Before `clean-seeds`, finish every comparison that depends on the returned seed IDs, including complete saved rows,
source responses, reloads and intended removal effects. Restore server-source hooks and temporary membership changes.
`clean-seeds` removes every journaled cohort in that worker. Then read back disappearance of all recorded temporary IDs
and preservation of complete original A/B rows.

## Gotchas

Setup's Onboarding step offers `First Week Operations` when Training is on and the member can configure both
features. Follow the [Setup feature steps](organization-setup.md#feature-steps) for its native
`Add First Week Operations and continue` journey. When changing the apply request composition, also verify the ordinary
signed-in `POST /org/ORG_ID/api/starter-configuration-packs/first-week-operations/apply` separately from native
Dashboard interaction. Applying as an Organization owner must create "Complete unit orientation" as a Training step
linked to "Unit Orientation"; reload and reapply must skip existing artifacts without duplicates. A view-only actor
must receive 403 with unchanged Types/Templates/Steps. Preserve provider readbacks and remove only recorded synthetic
artifacts through the ordinary delete endpoints before seed cleanup. API/provider observations alone do not establish
the native Setup journey.

- Page-data responses include session credentials. Redact access/refresh token values before saving or sharing captures,
  including flattened credential slots; preserve all source facts and error outcomes.
- SvelteKit can return HTTP 200 with serialized route errors. Foreign denial must inspect the node status/message and
  absence of A data, not only the transport status.
- The switcher preserves Calendar when used there. Enter B's Dashboard before releasing the held A Dashboard response;
  whole-navigation isolation does not prove individual deferred-source isolation.
- Active packet progress excludes the retired step, so it is two of three (67%), not 75%.

## Page layout

The page opens with a header and three bands, each under a 2px rule. The eyebrow reads
`DASHBOARD · <UNIT> · <N> PERSONNEL` once the data is in and drops the count while loading. The title is the viewer day,
such as `THURSDAY 22 OCT`. Quick add appears beside the title only when an active section offers an entry. `Strength`
holds Bottom line (400px) and the 14-day forecast with the by-group strip under it, `Action` holds Needs you and On duty
(340px), and `Readiness` holds one column per active section that has one, in the order Training, Critical tasks,
Evaluations, Arriving and leaving. Bottom line sits beside the forecast once the page content is at least 936px wide
(from about 1260px with the sidebar open) and stacks above it below that. Below 1024px On duty stacks under Needs you.
Needs you shows up to nine rows; from ten it shows seven and a fold row whose `Show all N` expands in place. A row
narrower than 672px puts its label and timing on the first line. On duty holds Tonight and tomorrow, one row per
Calendar lane in lane order, and Coming and going for the next seven days. An assignee name stays on one line and ends
in an ellipsis at every width; its cell's `title` and the accessibility snapshot keep the full name. When On duty has
nothing to show, Needs you takes the full width. A section whose feature is switched off contributes no row, lane,
column or button.

A viewer without the Calendar lane gets one note in the Strength band,
`You do not have access to Calendar availability, so strength is not shown.`, and no Unfilled row, On duty or forecast
lane, because the server withholds that data. A roster with no active People reads
`No active personnel yet. Strength shows here once people are on the roster.` instead of `0 of 0`.

While the workspace is pending, each band shows skeletons shaped like its content and one visually hidden
`role="status"` reads `Loading Dashboard`. The bands fill as soon as the workspace lands, without waiting for the
summary. While the summary is pending, the Training and Critical tasks columns show a visually hidden
`Loading <subject>`, skeletons for the figure and bar, and a skeleton stand-in note with the same sentence shape as the
real one, so the column keeps its height at every width. Needs you shows one skeleton row under its rows. To drive it,
run `$V server-source arm personnel_trainings hold 1 90000`, reload with a `layout-shift` `PerformanceObserver` armed,
scroll the Readiness band into view and capture it, then `$V server-source release` and `restore`. The columns keep
their rects and the observer records nothing from them. Needs you rows the summary adds still move the content under
the queue. A failed summary source keeps every band: the Training and Critical tasks columns each read `Couldn't load <subject>. Reload the page to try again.` for a viewer with that access, and Needs you
says `Needs you is incomplete. Training items could not load.` under its rows, or in place of
`Nothing needs you right now.`. It names only failed columns whose section feeds Needs you, so Critical tasks never
appears there. One `Retry Dashboard` alert sits above the bands; a viewer who reads neither summary source sees neither
the note nor the alert. A failed background refresh after a successful load keeps the last values and shows nothing. A
save's refresh that fails before the first summary arrives shows the same load error, and a first summary that lands
during or after that refresh still replaces it. Only a save from an open dialog that outlives a switch to another
Organization and back can start a refresh before the first summary, and no fixture actor belongs to two Organizations
with a summary-refreshing save, so no recipe drives that path. A failed workspace source is caught by the Dashboard layout, which replaces the whole page. Steps live in
[Dashboard and Training states](training-form-states.md#driving-it-with-verifyapp).

## Viewer day

With a browser zone whose day differs from UTC (see the [skill](../SKILL.md#launch)), reload the Dashboard after signing
in. The title and the breadcrumb both name the browser day, and both come from the page load, not the browser clock.
Strength, Tonight and tomorrow, and Coming and going must agree with Calendar's `TODAY` line, and the Training column
must agree with the Training pages on the browser day; a record expiring on that day is not counted expired. The
Critical tasks column must agree with the Critical Tasks pages.

## Strength band

A Person counts once a day. When entries overlap, the status type first in catalog order wins, then the entry that
started first. Assigned is the active scoped roster. A duty day is a weekday that is not a stored holiday or closure in
`special_days`; the bootstrap reads those in the same `Promise.all` as the other workspace sources, so a `special_days`
hold or `fail-hard` behaves like `availability_entries` in step 8 and a failure replaces the page through the Dashboard
layout. A duty day below the Organization's strength floor (Settings › Features, 80% by default) is flagged: amber count
and label, and one amber band across each stretch of adjacent flagged columns. Weekends and closures stay dimmed and are
never flagged, even below the floor, so a run that crosses a weekend shows two bands while the headline counts it as one
run. A flagged today turns the hero number amber. The range and lowest day in `Steady` and `N to M available` come from
duty days only, and a flagged duty day always outranks `Steady`.

Worked examples, from `$V seed dashboard` as `dashboardView` on A at the default 80% floor:

- Bottom line reads `3`, `of 4`, `AVAILABLE · 75%`, amber. The strip has four blocks: three available and one
  Verification Training. The out list names `SPC Baker, Synthetic` with `back` and the first day no entry covers Baker.
  The tomorrow line starts `Tomorrow 3.`
- An absence that runs past the bootstrap window still reports its real return. Through Quick add › Status, give one
  Person Verification Leave from today through today + 30 and a second Verification Leave from today + 31 through
  today + 34. Give another Person the same first leave and a second from today + 32 through today + 34, leaving a
  one-day gap. After a reload the first reads `back` on today + 35 and the other on today + 31. With
  `server-source arm availability_entries hold 2` (the follow-up read for absences that reach the window's end) every
  band stays in its skeleton and no `back` date shows; `fail-hard 2` replaces the page like any failed availability
  read, and `Retry Dashboard` after restore shows both dates. `dashboardScoped` sees only its Alpha Person's return.
- The forecast flags today and every other duty day Baker is out; the headline reads `Below 80% today, back above on`
  the first duty day after Baker returns, by weekday alone when it is within a week. The legend lists Verification
  Training and `80% floor`.
- The by-group strip reads `BRAVO 0/1` (amber) then `ALPHA 2/2`. `Open calendar` opens A's Calendar on the month of the
  Dashboard's today, even if Calendar was left on another month.
- `dashboardScoped` reads `2`, `of 2`, `AVAILABLE · 100%`, `Everyone is available today.` and
  `Steady: 2 available every day`, and the strip shows only `ALPHA 2/2`.
- With the [nested Group tree](manage-groups.md#nested-group-tree) seeded as `orgOwner`, a `Group strength display`
  menu sits beside the `Available · next 14 days` heading, out of the layout flow, and holds `Show sub-groups`. On,
  each Group with sub-groups is a collapsed `aria-expanded="false"` button, so the strip lists `Bravo 0/1`,
  `2nd Platoon 9/9`, `Alpha 1/1` and `Unassigned 1/1`; a reload collapses it again. Opening `2nd Platoon` lists
  indented rows (`[data-band-level]`): `0: Bravo 0/1` below the floor, `0: 2nd Platoon 9/9`,
  `1: 2nd Platoon HQ 2/2`, `1: 1st Squad 6/6`, `2: 1st Squad HQ 1/1`, `2: Alpha Team 4/4`, `2: Bravo Team 1/1`,
  `1: 2nd Squad 1/1`, `0: Alpha 1/1` and `0: Unassigned 1/1`; each level sums to its parent and the top rows to the
  headline. Off, it lists `Bravo 0/1`, `2nd Platoon 9/9`, `Alpha 1/1` and `Unassigned 1/1` with no button, and the switch
  is absent when no Group has a child. The floor compares the exact fraction, so at 80% a Group with 159 of 200 available is
  flagged although it rounds to 80%.
- Load-time layout shift, measured with a buffered `layout-shift` `PerformanceObserver` installed by `navigate_page`
  `initScript` on reload at 1440x900, 1024x640 and 390x844 on 2026-10-29 (after #1968): the nested tree read `0`,
  `0.0297` and `0.1038` with `Show sub-groups` on and the same with it off. The page remembers the Strength forecast
  column's height (forecast, lanes and by-group strip) on this device per Organization URL segment and choice
  (`localStorage` `t2t:dashboard-forecast-height:<id or slug>:sub-groups` or `:top-level`, value `<height>@<window
width>`; at a slug URL the key uses the slug), once per load, so opening a Group does not teach the next load a taller column. A head script reserves it
  in the skeleton before first paint: with `availability_entries` held
  (`$V server-source arm availability_entries hold 1 30000`, then `release` and `restore`) the skeleton column measures
  the stored height (417 px off for the nested fixture at 1440; on stores 558). A first visit on a device has no hint
  and reads `0.0351` on at 1440, as does the first load after the window width changes, since a hint holds only at the
  width it was measured at; a stale taller hint (900, as after Groups were removed) reads `0.0497` once and is replaced
  by the measured height on that load. The 1024 and 390 readings come from the Bottom line skeleton and the stacked layout. Any reading above
  these is a regression.

Up to 40 People the strip draws a block per Person; above 40 it draws counts. Up to six Groups all show; above six the
lowest five show, at any roster size. `$V seed bulk-501` takes the roster past 40 People.

1. **Read.** At 1440 light and dark, then below 1024 and at 390, capture the band. At 1024 Bottom line stacks over the
   forecast; at 1280, 1366 and 1440 they sit side by side and all 14 days show without scrolling, each label on one
   line. From 640px wide the forecast is at least 480px wide and scrolls inside its own box only where its column is
   narrower (`scrollWidth` 480 against a smaller `clientWidth`), and a fade at the right edge marks more days until the end
   is reached, while the page itself never scrolls sideways. Under 640, as at 390 and 360, a roster whose days all
   have fewer than 1,000 available fits all 14 days with no scrolling and no fade (`scrollWidth` equals `clientWidth`: 358
   and 328): counts are 14px, the weekday sits over the date, and the Events and suspenses lane marks line up with
   their days. With the browser's text at 200% the chart is wider than the screen, scrolls with the fade, and its
   three-digit counts and two-digit dates stay apart. At 320 it scrolls by 32px. When any day has 1,000 or more available (`$V seed bulk-501` three
   times gives 1,506), the phone chart keeps the 480px width and every exact count, so it scrolls with the fade as it
   does from 640px. After one `$V seed bulk-501` at 390 (504 People), the counts strip and the out list fit the
   screen, and each count row keeps its `N more`.
2. **Toggles.** As `calendarOperate`, run `$V seed bulk-501` and put 100 `MapChunk` People out today through Calendar
   Bulk status (search the seed's `MapChunk<tag>0`, `Select available`, a span ending today). On Dashboard, `All N names`
   counts everyone out today and expands in place: `aria-expanded` turns true, `aria-controls` resolves to the
   `Everyone out today` list, and the label reads `Fewer names`. Collapse and expand again; the list keeps its controlled
   ID and shows the same absent People. With seven or more Groups that hold People (create them under Manage groups),
   the by-group strength list shows the lowest five, and `All N groups` behaves the same way and reads `Fewer groups`.
   Remove the added statuses through Bulk status Remove and the Groups, then run `clean-seeds`.
3. **Floor.** As `orgOwner`, open Settings › Features, set Strength floor to 70 and choose
   `Save strength floor` (a blur alone does not save). Return to Dashboard: the legend reads `70% floor`, the dashed line
   drops, the flags and the amber hero clear, and the headline becomes the range with its lowest day. Reload and read
   again, then set 80 back and save.
4. **Pending and failure.** Use step 8 with `availability_entries` and `special_days`: held, each band keeps its
   skeletons and `aria-busy`; released, the band settles with the numbers above. With `fail-hard`,
   `Unable to load Dashboard` replaces the page and `Retry Dashboard` recovers it after `server-source restore`.

## Readiness row

Each column has a title, a big figure, a bar and a note, then a link to its owning page. Bar shares are green for good,
amber for warning and red only for the worst. Columns share the width equally and close ranks when a section contributes
none. From 640 to 1023 they wrap two to a row; below 640 they stack.

- **Training** shows the percentage of applicable required training that is current, rounded down as in Training
  Reports. The bar splits requirements into current, missing and expired. Both yellow and orange warnings stay
  current. Count each due-soon requirement in the separate note and count its Soldier once across all such
  requirements. Skip optional, exempt and inapplicable training. With Soldiers but no applicable requirements,
  show `—`. With no Soldiers, show `—` and `No Soldiers in scope.` The figure uses the unit's Training goal
  (default 90%), green at or above goal, amber within 20 points below it and red further down. Compare only visible
  top-level Groups with applicable requirements, rolling each subgroup into its parent. Show the lowest Group
  only when at least two qualify.
- **Critical tasks** shows the summary's overall readiness as `N%` ready, with the 30-day change in points. The bar
  splits the People with an applicable task into three disjoint shares: below the 70% threshold (red), at or above it
  with a task lapsing soon (amber), and ready (green). The note gives the People below the threshold and the tasks
  lapsing within the window.
- **Evaluations** shows the `past thru` count, red above zero, with the Evaluations page's own wording. The bar splits
  `past thru`, `thru in 30 days`, `thru in 31 to 60 days` and `current`, counted on the viewer day, so an evaluation
  due in 45 days is `thru in 31 to 60 days`. The note gives the 30 and 31 to 60 day counts, then the current count.
- **Arriving and leaving** shows the losses in the loss window, a tick per loss on a line the length of the window, and
  the nearest three by name. With Onboarding access it adds the active packet count and links to Onboarding; otherwise
  it links to Personnel.

Worked examples from `$V seed dashboard` on A:

- `dashboardView` has four columns. Training reads `40%` in red with 2 current, 1 missing and 2 expired,
  `1 requirement due soon across 1 Soldier.` and `Bravo is lowest at 0%.` Critical tasks reads
  `14%` ready with all four People below the threshold (`4 of 4 Soldiers below the 70% threshold`). Evaluations reads
  `1` past thru with `1 more thru in 30 days and 1 in 31 to 60. 1 current.` Arriving and leaving reads `1` with the
  Loss Person's ETS by name and `1 Soldier in onboarding.`
- `dashboardScoped` reads Training `33%` with no due-soon records or Group comparison, Critical tasks `25%` with
  `2 of 2 Soldiers below the 70% threshold`, and Evaluations `1` with `None thru within 60 days. 1 current.`
- `dashboardNone` has only Arriving and leaving. Without Training, Critical Tasks or rating access the other three
  columns are absent, not empty, and the page data carries no Critical Tasks summary.

1. **Read.** At 1440 in light and dark, then below 1024 and at 390, capture the row as `dashboardView`.
2. **Reflow.** Run `$V dashboard-access dashboardView no-critical-tasks` and arm
   `$V server-source arm personnel_ict_completions fail-hard`, then reload. The row has three columns that fill the
   width, the page settles without a failure, `server-source state` shows the arm unmatched and the page data has no
   `ictlSummary`. Restore the hook and run `dashboard-access dashboardView restore`.
3. **Pending and failure.** Hold `personnel_trainings` with step 8: each column keeps a skeleton shaped like it. With
   `fail-hard` and a reload, Training and Critical tasks read the inline failure and Needs you drops its two Expired
   rows and its Due soon row for the incomplete note, while Strength, Evaluations and Arriving and leaving render. `server-source restore`,
   then `Retry Dashboard` brings back the figures and the Expired and Due soon rows with no alert.

## Quick add

Each active section contributes its entries in order: Status (Calendar availability, `calendar.manageAvailability`, only
once a status type exists), Training record (`training.recordCompletions`, only when an actionable Person and Training
type pair is not exempt), Start onboarding (`onboarding.manageWorkflows`) and Tasking (`calendar.manageTaskings`, with
Events & Taskings on). Every entry but Tasking needs a loaded Person the viewer may act on. For Start onboarding that
Person must have no active packet, unless the viewer may create Personnel and can add the arrival. If the dialog chunk
fails to load, a toast appears and the next click tries again. Start onboarding and Tasking are primary; the last
primary entry shown is filled and every other entry is outlined. With no entry, the `Quick add` label is absent too.
Status and Training record open a picker (`Add status`, `Add training record`) whose `Person` combobox lists only People
the viewer may act on, by last name, then the shared `Set Personnel Status` dialog, or `Add Training Record`
(`Edit Training Record` when the Person already has a record of that type). Status starts on the viewer day. A Person
exempt from the chosen Training type keeps `Continue` off, with a note that exemptions change on the Training page.
Start onboarding opens `Start Onboarding` directly, and Tasking opens the `Create tasking` sheet at once with a
skeleton that fills with the form when `GET api/calendar-taskings/choices` answers. None of these reads anything at page
load: Training record reads the Person's records on `Continue` and Start onboarding reads templates and ranks
(`GET api/onboarding/start-options`) as it opens.

On the plain fixture as `orgOwner`, Bottom line reads `2`, `of 3` with Baker out, Training reads `25%` with
1 current and 3 missing requirements, and Arriving and leaving reads `No one in onboarding.`

1. **Visibility.** `orgOwner` sees all four with Tasking filled. `dashboardView` sees no entry and no label.
   `calendarOperate` sees Status and a filled Tasking, `calendarScoped` Status, `rosterManager` only Training record and
   `onboardingPersonnelScoped` only Start onboarding. Personnel-none operators (`rosterScoped`, `onboardingScoped`) load
   no People, so they see nothing. `calendarScoped`'s Person list and `onboardingPersonnelScoped`'s Member list name
   only `SPC Able, Synthetic`, and the latter keeps `Add Person`.
2. **Status.** By keyboard: `Status`, ArrowDown, type a name, Enter, Tab to `Continue`, Enter. Arm
   `$V network arm-fail PAGE availability` and choose `Add Status`: the `Could not save status. Try again.` toast
   appears, the dialog stays open and Bottom line is unchanged. Restore and save. Bottom line drops by one at once and
   the dialog lists the entry under `Current Status`, as on Calendar. Reload and read again.
3. **Training record.** Pick Able and Verification Required Training. Arm `$V network arm-hold PAGE personnel-trainings` and choose
   `Continue`: the fields disable and `Continue` spins until `network release`. For the Person's current record, set an
   old completion date so `STATUS` reads `Expired`. Arm `arm-fail` on the same family and choose `Save`:
   `Training record was not saved` shows inline. Restore and save. The dialog closes, one `GET api/dashboard/summary`
   refreshes the summary without another workspace bootstrap. Training drops to `0%` with
   1 expired and 3 missing requirements. Reload and read again. To fail that refresh, arm
   `$V server-source arm personnel_trainings fail-hard 2` before `Save`; the save's own read is the first match. The
   save returns 200 and `GET api/dashboard/summary` returns 500. Training keeps the values it showed before the save,
   with no alert and no `Loading Dashboard`. Restore, reload, and the saved record counts.
4. **Start onboarding.** Arm `arm-hold PAGE onboarding/start-options` and open it: a skeleton dialog reads
   `Loading onboarding templates.` with only `Cancel`. Arm `arm-fail` on the same family and open it again:
   `Could not open Start Onboarding` with `Try again`, which then loads the dialog. Choose a Member (the picker takes
   several; the button reads `Start onboarding for N people`) and note the template's active steps and each Person's
   completed Training. Arm `arm-fail PAGE onboarding` and choose
   `Start onboarding for 1 person`: `Onboarding not started` shows inline. Restore and start. Arriving and leaving counts the new
   packet at once (`1 Soldier in onboarding.` on the plain fixture, `2 Soldiers in onboarding.` after `seed dashboard`).
   One `GET api/dashboard/summary` refreshes Training readiness for the updated population. The returned completion stays
   visible while that read is pending and after a stale summary; a failed refresh keeps the last values. Reload and read
   again.
5. **Tasking.** Arm `$V network arm-hold PAGE calendar-taskings/choices` and open Tasking: one sheet slides in with the
   skeleton and `Cancel`. `network release`: the same sheet fills with the form, with no second slide, and focus on
   `Required outcome`. Native recording shows one slide. `network restore`, arm the hold again and open Tasking, then
   press Escape while held: the sheet closes and focus returns to `Tasking`. A later release opens nothing.
   `network restore`, arm `arm-fail` on the same family and open Tasking: the skeleton sheet closes at once, the
   `Could not open Create tasking. Try again.` toast shows, no form appears and focus returns to `Tasking`. Capture one
   continuous sheet at 1440, 1024, 900 and 390. A fresh `orgOwner` Dashboard opens the owner setup prompt, whose
   overlay takes the first click; press Escape before Quick add. For a late answer after a switch, as `calendarSwitch`
   switch to B, go Back to A, hold the read and open Tasking, then go Forward: B shows no sheet, and after release no
   sheet or toast.
6. **Header.** Capture it at 1440 light and dark, at 900 and at 390. Below 1024 the group wraps under the title and
   stays right-aligned, as every `PageHeader` aside does; at 390 the primary button wraps to its own line.
7. **Same dialogs.** `AvailabilityModal`, `TrainingRecordModal` and `StartOnboardingModal` each exist once, and the
   Dashboard loads them through their feature's `index.ts`. Calendar's empty day, a Training matrix cell and
   Onboarding's `Start onboarding` still open them, and Training's keeps `Delete`.
8. **Page-load cost.** Opening the Dashboard sends the same requests as before Quick add, cold (a new `actor` context)
   and warm (reload). The reads above happen only when a dialog opens.

## Administration

An owner or admin sees up to three more kinds of Needs you row, each a link with no action button. `Approval`
(warning) reads `1 archive request to review` or `1 deletion request to review` (`N ... requests` for more) with
`Oldest from 7 Nov` and links to `settings/approvals`. `Not delivered` (danger, ranked above Approval and Unfilled) reads
`Invitation to <email> was not delivered`, `Resend it, or revoke it and invite again` and the expiry as the timing, and
links to `settings/members`. `Expiring` (warning, ranked below Unfilled) reads `Invitation to <email> is about to expire`,
`Not accepted yet` and `expires in 2 days`. An invitation whose latest email failed gives one `Not delivered` row even
when it also expires within 72 hours. An expired, revoked or accepted invitation never gives a row, and a member never
sees one or a pending placeholder. Rows load after the page: while the source is pending one skeleton row sits under the
list, a failure leaves the other rows and adds `Needs you is incomplete. Settings items could not load.` with
`Try again`. A row leaves on a reload once its cause is handled.

Run `$V seed invitation-attention` and `$V seed deletion-sources`, then as `deletionRequester` submit one `personnel`
and one training-record request through `$V deletion-request PAGE orgA submit` (see
[Deletion requests](deletion-requests.md)).

1. **Owner and admin.** As `orgOwner` at 1280 and 390, then as `orgAdmin`, open Dashboard. Needs you lists `Not delivered`
   for `soonAndFailed` and `failed`, one `Approval` row each for `1 archive request to review` and
   `1 deletion request to review`, and one `Expiring` row for `soon`. `later` and `lapsed` give no row. Each invitation
   row's `expires …` label counts calendar days in the browser zone from today to the seed time plus that fixture's
   `hoursToExpiry` (20, 240 and 48), so derive the expected label from the seed time rather than assuming one. Save the
   snapshot and read the three link `url`s.
2. **Member.** As `orgMember`, Needs you reads `Nothing needs you right now.`. Fetch `/org/<orgId>/__data.json` from
   the page and parse its first line: the member's `adminAttention` is `null`, and the owner's is a streamed `Promise`.
3. **Clearing.** From Members `Revoke` the `failed` invitation (confirm), and from Approvals `Deny` the archive
   request; reload Dashboard. Both rows are gone and the `soonAndFailed`, deletion and `Expiring` rows remain. The Settings
   nav badge on Members matches the pending, unexpired count and ignores `lapsed`.
4. **Pending.** `$V server-source arm organization_invitations hold 1 120000`, reload Dashboard: the other rows show with
   one aria-hidden skeleton row below them. `server-source release`, then `restore`.
5. **Failure and retry.** `$V server-source arm organization_invitations fail-hard`, reload: `server-source state`
   shows the synthetic 500, the other rows stay and the note reads `Needs you is incomplete. Settings items could not
load.` with `Try again`. Press `Try again`: the three administration rows return without a reload and the count
   reads `NEEDS YOU · 5`. Finish with `server-source restore` and `clean-seeds`.

## Actions

A Needs you row offers one action when the viewer may take it; otherwise only its link remains. Past thru offers
`Update status` (`ratingScheme.updateEntries`), Expired and Due soon `Record class` (`training.recordCompletions`), Unfilled
`Fill N days` (`calendar.manageAssignments`, N at most 7), Stalled `Check off` (`onboarding.manageWorkflows`) and
Leaving `Award started` (`personnel.manageRecords` on that Person). A Short Tasking offers `Pick N` and a Conflict
`Swap` (`calendar.manageTaskings` on its Group or the Organization); each expands the row into person slots, like
`Fill N days`, and only one such row stays open. `Check off` is a link to Onboarding with that packet open, because
completing a step needs the Onboarding workspace. While an action opens or saves, its button reads
`aria-disabled="true"` and ignores a second press. A failed save keeps the row and shows the message in it, as a
`role="alert"` line or inside the open dialog or panel, with no toast. A saved row leaves the queue and focus moves to
the action, or else the link, of the row now in its place, or to the empty state (the incomplete note when the summary
failed) once the queue is empty. Closing a dialog or panel returns focus to its button. In the Fill panel, choosing a
day opens the duty picker. While its code loads, that day shows a spinner and `aria-busy`. If it fails to load, the
panel shows `The duty picker did not load, so this day cannot be swapped yet.` with `Try again`, keeping the chosen day.
The harness cannot fail a script chunk (`emulate` refuses `Offline` under the network allowlist), so the component test
covers that failure. None of these reads anything at page load.

After `$V seed dashboard`, as `orgOwner` at 1440:

1. **Visibility.** `orgOwner` sees all five. `dashboardView` sees none. `calendarOperate` sees only both `Fill 7 days`,
   `rosterManager` `Record class` and `Award started`, `manager`, `personnelOperate` and `personnelScopedOperate` only
   `Award started`, and `onboardingPersonnelScoped` `Check off` and `Award started`. `calendarLane` (Calendar operate,
   Personnel `none`) still sees both `Fill 7 days`, and its Group Duty panel suggests Groups. `rosterScoped` and
   `onboardingScoped` load no People, so their queue is empty.
2. **Update status.** Focus `Update status` on `NCOER for SPC Able, Synthetic` and press Enter. The Evaluations entry editor
   opens on that entry with its Workflow section at Not tracked. Pointing at or focusing `Update status` starts
   `GET api/rating-scheme?entry=ID`; the press reuses that read, so the pair sends one. If the read fails before the
   press, the press sends it again. While it loads the button reads `aria-disabled="true"` and `aria-busy="true"`
   (`arm-hold PAGE rating-scheme` shows it until `release`). With `arm-fail PAGE rating-scheme` armed, the row shows
   the failure in a `role="alert"` line and stays. Arm
   `$V network arm-fail PAGE rating-scheme/ID/workflow`, then press `Mark completed` in the editor. One
   `POST api/rating-scheme/ID/workflow` returns 503, `The workflow did not move` shows in the editor and the row stays.
   After `network restore`, press `Mark completed` again: the POST returns 200, the row leaves, the count drops by one
   and focus moves to the next row's action. A second Evaluations page that moved the entry first makes the same refusal
   real with a 409. `$V rows rating_scheme_entries orgA id ID` reads `completed`; after reload the row stays gone and Evaluations
   shows the entry Completed. `Start tracking` or another step keeps the editor open with the row in place.
3. **Record class.** Press `Record class` on Baker's Expired row. (A Due soon row opens the same dialog for the
   Soldiers inside that type's warning window, none checked; the saved row leaves the queue and stays gone after reload.) `Record class` lists the expired People the viewer may
   record, none checked, with today's completion date. Press `Select everyone who needs it (N)`, arm `arm-fail PAGE personnel-trainings/batch` and choose
   `Record N`: `Class was not recorded` shows in the dialog, which stays open. Restore and record: one
   `POST api/personnel-trainings/batch`, then one `GET api/dashboard/summary`, and the row leaves at once. A completion
   date old enough that the new record is still expired keeps that Person on the row. After a current `Record class`,
   correct the same Person to an expired date through **Quick add → Training record**: the Person returns to the Expired
   row once the summary refresh lands. Read the new `personnel_trainings` row, reload, and confirm the Training matrix
   shows that cell Current. After `$V seed dashboard-currency`, a `Dashboard Currency` row's dialog asks for an
   `Expiration date` instead: recording it saves `expiration_date` as entered and `completion_date` null, including over
   an existing record, and the Training record dialog shows that date under `EXPIRATION` with status Current.
4. **Fill.** Press `Fill 7 days` on the Verification Staff Duty row. Only now one `POST api/duty-rosters/fill/preview`
   with the type, today, the first shown open day as `from` and the seventh as `through` asks for the picks the duty
   planner's `Fill from roster` makes for those days; no `duty-rosters/day` read is sent. With
   `$V network arm-hold PAGE duty-rosters/fill/preview` armed, every card shows skeletons under `aria-busy="true"` and
   `Assign all 0` stays disabled until `network release`. With `arm-fail` on the same family, `Cancel` and expand again:
   `Roster counts could not be loaded.` shows with `Try again`, every card reads `Not suggested` and `Count unavailable`
   and is disabled, the list is not busy, and `Assign all 0` stays disabled. `Try again` once restored sends one
   preview. The panel names up to seven open days, each with the preview's pick and `count N` under the name,
   `count N · back from …` for a pick returning from a status, and the planner's skip note
   (`Skipped SPC … (N). On …, count holds.`) under a pick that passed someone over;
   `Suggested: available that day, next up on the roster. Choose a day to swap.` sits below. The roster's rule decides,
   so a small pool takes turns and nobody is left out for having a day already: right after `seed dashboard` the seven
   days from tomorrow read Able `count 1`, DashboardLoss<tag> `count 2`, Unassigned `count 3`, then Able,
   DashboardLoss<tag>, Unassigned and Able, each `count 3`. Open the duty planner's `Fill from roster` for Verification
   Staff Duty with the same first and last day: it previews the same seven people with the same counts. A day the
   preview leaves unfilled reads `Open` and `Nobody eligible is free`. Past seven, `Open duty planner for N more` links
   to the planner. Swap a day with Enter on its card: the picker reads that day's roster with one
   `GET api/duty-rosters/day?typeId=…&date=…&today=…`, lists the pool by count, and finds someone off the roster only by
   a name search (`…, not on this roster`). Choosing a name saves that day at once as a hand assignment with one
   `POST api/daily-assignments/batch` (`source` `manual`), and the write refreshes the open picker's day read once, as
   in the planner. Its card stays in place reading `Assigned`, the chosen name and `Saved`, the other cards show
   skeletons, and one more preview over the remaining open days re-plans the later days around the saved one. A failed
   swap keeps the picker open and shows the message in the panel. `Assign all N` writes exactly the previewed picks with
   one `POST api/duty-rosters/fill` (`source` `roster`), the panel closes and the row's count drops, with focus back on
   `Fill` while days remain, or on the next row's action or link once the row has left. Change the roster as a second actor after
   previewing. Arm `$V network arm-hold PAGE calendar-range` and choose `Assign all N`. After the 409, the panel
   shows `Reading assignments…` with retry, swaps and submission disabled while the first read is held. Release it.
   The row shows `The roster changed since this preview. Review the new picks and fill again.` and one more preview
   shows the new picks. Nothing is saved. Repeat with a failing calendar-range read. The panel asks for the latest assignments,
   blocks edits and offers Try again. Close and reopen the fill. Expect one automatic attempt, then manual retry
   if it still fails. Restore reads and visit the planner for those dates. Returning to the same fill after fresh
   coverage shows the revised preview without another recovery request. Nothing saves until confirmation.
   Arm `$V feedback arm PAGE` and `arm-fail PAGE duty-rosters/fill`, then choose `Assign all N`:
   the panel shows the failure, focus is on `Assign all N` (also when the fill covered every open day, so the row left
   and came back), `$V feedback state PAGE` has no entry and the rows are unchanged. Read
   `$V rows daily_assignments orgA date DATE` for each day, reload, and find the same names on the Calendar lane.
   `Cancel` closes the panel with nothing saved. A roster whose weekend mode is No duty details nobody on weekends or
   the Organization's Special Days, so those are not unfilled: send an authenticated `PUT api/assignment-types/roster`
   from the page that keeps Staff's pool rules and excusals and sets `weekendMode` to `none`, then reload. The Staff row
   reads `9 Verification Staff Duty days unfilled` with no Saturday or Sunday in its days, `Fill 7 days` shows Fri 23
   and Mon 26 through Mon 2, the preview's `through` is Mon 2, and `Open duty planner for 2 more` links to the planner;
   restore `same` afterwards. As `calendarScoped` (Alpha), `Fill 7 days` on Staff sends no `duty-rosters` read and
   suggests people in scope who are available that day in name order, never the same person twice, each reading
   `Available`, under `Suggested: available that day, in name order. Choose a day to swap.`; a Group duty reads no
   roster either. A status whose roster effect is Still available keeps nobody off: as `orgOwner`, create one with
   `POST api/status-types` (`rosterEffect` `available`) and give Able that status today through `POST api/availability`.
   The panel still suggests Able on today, and its swap picker lists them with no unavailable note. Delete the entry and
   the type afterwards.
5. **Check off.** Focus `Check off` on the Stalled row and press Enter. Onboarding opens with the seeded packet's panel
   open at its waiting step.
6. **Award started.** Arm `arm-fail PAGE personnel/PERSON_ID/award-tracking` and press `Award started` on the Leaving
   row: the row stays with the message under it. Restore and press again: one
   `POST api/personnel/PERSON_ID/award-tracking`, the row leaves and focus moves on.
   `$V rows personnel_extended_info orgA personnel_id PERSON_ID` has `award_tracking_acknowledged_at`. After reload the
   row stays gone.
7. **Denial.** As `dashboardView`, send the same four writes from the signed-in page (or
   `$V artifact-http dashboardView orgA PERSON_ID POST award-tracking BODY_FILE` for the award) and require `403` for
   each, with the rows unchanged.
8. **Widths and keyboard.** Capture the open Fill panel at 1440 light and dark, below 1024 and at 390 light and dark:
   the cards wrap, the page never scrolls sideways, and a scrolled row stays under the sticky header. Every step above
   runs from the keyboard alone.
9. **Summary failure.** Arm `$V server-source arm personnel_trainings fail-hard` and reload: Needs you says
   `Needs you is incomplete.` under its rows and offers one `Retry Dashboard`. The other rows keep their actions, and
   `Award started` on the Leaving row still saves and removes it. Acknowledge every remaining row and focus lands on the
   incomplete note, not `Nothing needs you right now.` Restore and press `Retry Dashboard`.
10. **Page-load cost.** Opening the Dashboard sends the same requests as before these actions. Each dialog, panel and
    Training, Calendar or Rating Scheme module loads only when its action opens.

## Features off or not set up

Settings › Features (`settings/features`) stores the unit's switches in `organizations.disabled_features`. Availability
and Calendar cannot be off. A feature that is off adds no Needs you row, readiness column, Quick add entry, On duty
block or forecast lane, and its sidebar link is gone. The bootstrap, the page summary and
`GET /org/ORG_ID/api/dashboard/summary` skip its reads, and each read also needs the viewer's lane: a member whose
Onboarding lane is `none` gets no packets even though Personnel access would let the provider return them.

A feature that is on but holds nothing is not set up: Onboarding with no template, Training with no training type,
Critical Tasks with no active task (`ictlSummary.hasActiveTasks` false; a failed summary is unknown, not empty) and
Evaluations with no rating scheme entry. Its section adds nothing for anyone, so Start onboarding goes and Arriving and
leaving drops its onboarding sentence and links to Personnel. Owners and admins also see one dashed `Admins only` hint
per gap under the readiness columns, reading `<Feature> is on, but <gap>, so it isn't shown here.` with a fix link,
`Turn off <feature>` to `settings/features`, and `Dismiss the <Feature> hint`. Dismissal is kept in this browser under
`t2t:dashboard-setup-hints:<orgId>:<userId>`, and focus moves to the next hint. With no column and no hint left, the
Readiness band is omitted.

The base fixture already has a gap: as `orgOwner` on A, Readiness shows Training, Critical tasks and Arriving and
leaving, with the Evaluations hint (`Add an entry` opens `evals`). `seed dashboard` adds rating entries and templates,
so it removes that hint. Toggle switches natively on the Features page from the bottom row up: each save shows a toast
that covers the lowest switch at 1440 × 1000, and a click there lands on the toast. Read `$V rows organizations orgA`
after each save, and restore every switch before cleanup.

1. **Feature off and not set up.** On a fresh worker, run `$V seed rating-scheme`. As `orgOwner`, delete
   `Verification Onboarding A` on `onboarding/templates` (`$V rows onboarding_templates orgA` reads `count` 0) and turn
   Critical tasks off. Arm `$V server-source arm personnel_ict_completions fail-hard`, open Dashboard and fetch
   `api/dashboard/summary` from the page. Critical Tasks is gone from the sidebar. Quick add is `Status` and `Training record`,
   both outlined. Readiness has Training, Evaluations and Arriving and leaving, filling the width, and the last reads
   `No one leaves in the next 180 days.` and links to `Personnel`. One Onboarding hint reads
   `Onboarding is on, but there are no templates yet, so it isn't shown here.` with `Create a template`. The refresh
   returns `ictlSummary: null`, and `server-source state` shows `matches: 0`. Restore. Capture 1440 light and dark and
   390 dark. The template deletion lasts until `verify:app restart`.
2. **Members.** As `dashboardView` on the same state, the columns match the owner's and there is no hint
   (`[data-setup-hint]` count 0).
3. **Dismissal.** As the owner, choose `Dismiss the Onboarding hint`, reload, and require the hint to stay gone and the
   localStorage key above to hold `["onboarding"]`. Another member, or the same member in B, still sees their own hints.
   Dismissing the last hint by keyboard moves focus to the Readiness heading (`Where the unit stands`), or to Needs you
   when no Readiness column remains.
4. **Everything off.** Turn off Losses and awards, Onboarding, Evaluations, Critical tasks and Training, arm
   `server-source arm personnel_trainings fail-hard` and open Dashboard. The sidebar keeps Dashboard, Calendar and Personnel.
   Quick add is `Status`. Strength, Needs you with only Unfilled rows, and On duty render, Readiness is absent, and the
   arm is unmatched. The page refresh returns every summary field null or empty. Capture 1440 and 390, then turn each
   switch back on.
5. **Lane gates.** After `$V seed dashboard`, `viewer` (Personnel view, every other lane `none`) reads Dashboard without a
   Stalled row, `1 Soldier in onboarding.` or an onboarding link. Its page data has `activeOnboardings: []`,
   `hasAnyOnboardingTemplate: false`, and empty `ratingSchemeEntries` and `trainingTypes`, and the refresh returns
   `onboardingPersonnelIds: []`. `dashboardView` on the same seed still shows the Stalled packet
   (`Dashboard Paperwork · waiting 8 days · 2 of 3`).
