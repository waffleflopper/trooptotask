# TroopToTask feature map

This is the user-facing map for the owned synthetic web app. `npm run --silent verify:app -- plan` chooses the files a
change needs; a maintenance pass exercises every file. The [verification skill](../SKILL.md) owns planning, launch,
doctor, native DevTools commands, generic synthetic controls, evidence and cleanup.

Expected results come from the selected issue's acceptance and the
[Organization/Group authorization rules](../../../../docs/architecture/AUTHORIZATION_AND_PROVIDER_BOUNDARIES.md).
Fixture identities make those rules observable; application output does not define the expectation.

## Baseline preconditions

- Set `WORKER=1` for the default owned worker or `WORKER=2` for the second session, and use it for every command,
  including restart and the helper. Run `npm run --silent verify:app -- doctor --worker "$WORKER"` and keep its
  candidate, origin, and browser version. Never drive another worktree's session.
- `fixture` reports Organization/Group/Person/status/Sign-in Roster IDs and fixed dates. Organization A has Alpha/Able,
  Bravo/Baker, an unassigned Person, saved Alpha/mixed/unassigned rosters, and a historical March status. The Alpha
  roster has a synthetic signed PDF and a deliberately older Personnel snapshot. Organization B has Foreign, a private
  roster, and private Calendar data. Today's seeded Baker training and the modal's default date use the local date
  returned by `fixture`.
- Use `npm run --silent verify:app -- login manager|viewer|scoped --worker "$WORKER"` for Personnel. Set
  `V="node .agents/skills/verify-trooptotask/helpers/control.mjs --worker $WORKER"`, then run `$V actor ROLE calendar`
  (or `calendar/settings`, `calendar/bulk`, `calendar/reports`) for Calendar actors. Each actor gets an isolated browser
  context; record its returned page ID and Organization ID.
- Catalog deletions and federal-holiday reset change original seeded rows. Drive those after journeys that need the
  rows, or restart only this owned worker before the next dependent journey. After restart, run `doctor` and
  `$V fixture` again and use fresh page/fixture IDs; `clean-seeds` only removes helper-created temporary rows.

## Driving conventions

Use `PAGE` for the returned page ID. For a control with a unique accessible name, `$V click PAGE ROLE NAME` and
`$V fill PAGE ROLE NAME VALUE` snapshot and act in one call. Otherwise take a fresh `take_snapshot`, select the UID
beside the named control, and repeat after a dialog or navigation:

```bash
npm run --silent verify:app -- tool take_snapshot "{\"pageId\":$PAGE}" --worker "$WORKER"
npm run --silent verify:app -- tool click "{\"pageId\":$PAGE,\"uid\":\"$UID\"}" --worker "$WORKER"
```

Navigate between user pages through visible links and menus. For a fixed seeded date, use the Month and year picker,
then choose the relevant named Person row and date cell. If several cells have the same name, a narrowly scoped DOM
click on that visible row/day button through `evaluate_script` is allowed; do not call application handlers. Read-only
authenticated `fetch` through that same signed-in page can establish a denied status or compare known fixture IDs in
page data. The helper's `rows` command gives exact disposable-provider readback.

## Viewer-day checks

Operational "today" is the viewer's local day, so date checks need a browser day that differs from the UTC day. Choose
`Pacific/Kiritimati` (UTC+14) when the current UTC hour is 10 or later, otherwise `Pacific/Pago_Pago` (UTC−11). After
the first page opens, read `() => Intl.DateTimeFormat().resolvedOptions().timeZone` with `evaluate_script` and record
it; a different answer means the zone did not reach Chrome and the date check is unavailable, not passed. The first page
writes the browser's zone to the `t2t_tz` cookie and reloads its server data once on the browser day, with no manual
reload. A server-rendered date still on the UTC day after that is a failure. `$V fixture` dates such as `ui` still use
the host day; derive the browser day from `evaluate_script` (`() => new Date().toLocaleDateString('en-CA')`) and set up
date-boundary rows relative to it.

## Workspace reuse

Calendar, Training, Critical Tasks and Onboarding each load one workspace when the feature is entered. Moving between
that feature's own pages reuses the loaded workspace instead of reloading it. Pages with their own data, such as Reports
or Onboarding History, still load that data on each visit, but the shared workspace stays client state.

To prove reuse, clear resource timings with `evaluate_script` (`() => performance.clearResourceTimings()`), switch pages
through visible links, then read
`() => performance.getEntriesByType('resource').filter((e) => e.name.includes('__data.json')).map((e) => new URL(e.name).pathname + ' ' + new URL(e.name).searchParams.get('x-sveltekit-invalidated'))`.
Each digit of `x-sveltekit-invalidated` marks one server load in the route chain; a `1` in the feature layout's position
means the workspace reloaded.

## Workspace refresh

Every Lane workspace layout (Calendar, Critical Tasks, Dashboard, Evals, Onboarding, Personnel and Training) keeps the
rows it last loaded on screen while a refresh of the same Organization is in flight. An open dialog, its typed text,
scroll position and filters survive it. A refresh that fails keeps those rows and adds `<Feature> could not be refreshed`
with `Retry <Feature>` above them. A different Organization, user or access level drops the page to its loading state at
once and empties the lane's stores; a denial shows the lane's restricted notice. Only the first load shows a skeleton.

The shell refreshes the workspace when the tab regains focus after 60 seconds away, at most once every 90 seconds. To
drive it, open a dialog on the settled page and type into a text field, then mark the dialog and dispatch the blur with
`evaluate_script`: `() => { document.querySelector('[role=dialog]').dataset.proof = 'same-node'; window.dispatchEvent(new Event('blur')) }`.
Wait at least 90 seconds through `evaluate_script` timers of 25 seconds or less each. Arm
`$V server-source arm TABLE hold 1 30000` with the feature's table (`availability_entries`, `ict_tasks`,
`personnel_onboardings`, `personnel_trainings`, `rating_scheme_entries`, or `status_types` for Personnel, whose roster read
the `personnel` control does not match), then dispatch `window.dispatchEvent(new Event('focus'))`. After five
seconds `server-source state` must read `held` with `matches: 1`. While it is held and again after
`$V server-source release`, read the page: the dialog still carries `data-proof`, the field keeps its text, the rows
behind it are still mounted, no `role="status"` loading region shows, and a `layout-shift` `PerformanceObserver` armed
before the focus records nothing. Repeat with `fail-hard 1` in place of the hold for the failed refresh; its `Retry <Feature>` refreshes at once, but the next
focus refresh waits 90 seconds from the failed one. Drive one tab at a time: acting on another tab sends real focus
events that restart the away timer. Run it at
1280x800 and 390x844, with `emulate` `Slow 4G` when the check is about a slow connection, and finish with
`$V server-source restore`. A dialog that closes, an emptied field or a skeleton over the rows is a FAIL.

## Features

Each heading names the area that `plan AREA` selects. A recipe's frontmatter declares its area and the files it
exercises.

### App shell (`shell`)

- [Help guides](help-guides.md): the Help drawer, its `?help` history, search, step links, access notes and layout.
- [Organization switching](organization-switching.md): A/B isolation and delayed responses.
- [App shell and saved preferences](shell-preferences.md): shell chrome, person search (Cmd/Ctrl+K), preference persistence and the update-available notice.

### Shared UI (`shared-ui`)

- [Component family interaction contracts](component-foundation.md): field, menu, overlay and toast behavior.
- [Shared composition equivalence](shared-compositions.md): computed-style comparison of shared compositions.
- [Shared dialogs, date selection and tooltips](shared-ui.md): accessibility, focus and form consumers.

### Public pages (`public`)

- [Public and marketing pages](public-pages.md): public pages and their navigation.

### Identity and access (`identity`)

- [Trusted access and request isolation](access-context.md): admission, scope and denied writes.
- [Identity recovery, MFA and account security](identity-recovery-security.md): MFA, recovery, invites, setup and
  security settings.
- [Sign in and sign out](sign-in.md): public gate, session and sign-out.

### Dashboard (`dashboard`)

- [Dashboard composition and freshness](dashboard.md): source counts, packet progress, losses and delayed navigation.

### Personnel (`personnel`)

- [Archival and deletion requests](deletion-requests.md): submission, review and source effects.
- [Find personnel](find-personnel.md): search, roster views, scope, and the roster's status and Needs attention signals.
- [Invalid, stale and conflicting input](invalid-input.md): malformed, missing and conflicting input.
- [Manage groups](manage-groups.md): Group editor, order, batch membership, delete with reassignment, pins, denial and
  the nested Group tree seed.
- [Personnel artifacts](personnel-artifacts.md): counseling, documents, follow-ups and notes.
- [Personnel, Groups and settings forms](personnel-form-states.md): form failure and screen states.
- [Personnel Overview](personnel-overview.md): the Overview tab's streamed sections.
- [Personnel Readiness tab](personnel-readiness.md): training and critical-task tables and the drawer.
- [Personnel record lifecycle](personnel-records-lifecycle.md): create, import, archive and restore.
- [Rank catalog](rank-settings.md): rank packs, custom ranks and retirement.

### Calendar (`calendar`)

- [Availability status](availability-status.md): status entry lifecycle and recovery.
- [Bulk status changes](bulk-status.md): bulk selection and import.
- [Calendar access](calendar-access.md): read scope and denied writes.
- [Manual assignments](calendar-assignments.md): assignment planner and quick fill.
- [Calendar catalogs](calendar-catalogs.md): status and assignment type settings, including duty roster rules.
- [DA 6](calendar-da6.md): one duty roster's read-only DA 6 for a month, Show the work and print.
- [Calendar navigation](calendar-navigation.md): date range, filters and picker.
- [Events & Taskings](events-taskings.md): Events list and detail, create, edit and cancel, denied roles and the feature
  switch.
- [Reports and history](reports-history.md): Calendar reports and workbooks.
- [Special days](special-days.md): holidays, closures and federal reset.

### Training (`training`)

- [Sign-in rosters](sign-in-rosters.md): roster snapshots, signed scans and scope.
- [Training catalog and views](training-catalog-views.md): requirement types and saved views.
- [Training completions, matrix and reports](training-completions-reports.md): records, imports, matrix and reports.
- [Dashboard and Training states](training-form-states.md): Dashboard and Training screens in every state.

### Critical Tasks (`critical-tasks`)

- [Record Critical Tasks and inspect readiness](critical-tasks-completions-readiness.md): completions, status and
  reports.
- [Manage the Critical Tasks library](critical-tasks-library.md): task definitions, import and archive.

### Onboarding (`onboarding`)

- [Onboarding History](onboarding-history.md): finished packets and filters.
- [Onboarding packets, progress and history](onboarding-packets.md): packet progress, lifecycle and views.
- [Onboarding and Sign-in Roster states](onboarding-roster-states.md): Onboarding and roster screens in every state.
- [Onboarding templates and configuration](onboarding-templates.md): template and step lifecycle.

### Evals (`evals`)

- [Rating Scheme and Evals](evals-rating-scheme.md): rating chain, due dates and workbooks.

### Organization (`organization`)

- [Audit capture and safe projections](audit-capture-projections.md): audit summaries, details and masking.
- [Create an Organization](organization-creation.md): owner creation and retry.
- [Organization data exports](organization-exports.md): export contents, lifecycle and recovery.
- [Invite and accept Organization members](organization-invitations.md): invitation, setup and acceptance.
- [Manage Organization member access and ownership](organization-member-access.md): role, Group, name and ownership edits.
- [Organization settings and destruction](organization-settings-destruction.md): name, URL, settings and deletion.
- [Organization settings, creation and communications states](organization-settings-states.md): settings screens in
  every state.
- [Organization setup](organization-setup.md): guided steps, rail, Done summary and failures.

### Communications (`communications`)

- [Notifications, feedback and announcements](notifications-feedback.md): inbox, bell unread badge, feedback and announcements.

### Platform admin (`platform`)

- [Platform admin states](platform-admin-states.md): admin screens in every state.
- [Platform access, accounts and Organizations](platform-administration.md): platform admission, directories and
  suspension.
- [Platform Errors](platform-errors.md): capture, the toast's Report error, error groups, Resolve and recurrence.
- [Platform Feedback](platform-feedback.md): reply to Feedback, keep a staff note, make a GitHub issue, and the person's
  thread and reply under Account.
- [Platform Inbox](platform-inbox.md): approve or reject an access request and close Feedback from `/admin`.
- [Platform announcements, Feedback and Audit support](platform-support-content.md): admin content lifecycle and
  recovery.

## Lower-level checks

Browser recipes do not replace component, server, provider or SQL checks. For a code change, run the affected Vitest
files with `npm run test -- <file>` and follow the
[Definition of Done](../../../../docs/architecture/DEFINITION_OF_DONE.md#required-commands). For example,
`src/features/calendar/import/statusImportLane.test.ts`, `availabilityImport.server.test.ts`,
`stores/availability.svelte.test.ts`, `components/CalendarSettingsPage.test.ts`, `stores/specialDays.svelte.test.ts`,
Calendar route server tests, and Personnel/Group route tests cover behavior below the UI. The SQL controls
`supabase/tests/calendar_lane_unassigned_scope.sql`, `calendar_catalog_scope.sql`, `calendar_persistence_isolation.sql`,
`calendar_availability_import.sql`, and `personnel_unassigned_row_scope.sql` require the separately owned disposable
database procedure in the Definition of Done; never aim them at the existing local or remote database. A browser request
denial complements those checks, and a UI affordance does not establish RLS.

Run `node --test scripts/verification/pointer-drag.test.mjs` for its boundaries.

Run `node --test .agents/skills/verify-trooptotask/helpers/da6-fixtures.test.mjs` for the DA 6 seed's pick rule.

For focused checks of network response ordering, feedback and scoped request capture, run
`node --test .agents/skills/verify-trooptotask/helpers/network-control.test.mjs .agents/skills/verify-trooptotask/helpers/feedback-control.test.mjs`.

Run `node --test scripts/verification/outbound-controls.test.mjs` for the sink and fault boundaries and
`node --test .agents/skills/verify-trooptotask/helpers/identity-controls.test.mjs` for the command shapes and readback.

## Feature entry contract

Every feature file opens with frontmatter that `plan` reads:

```yaml
---
area: calendar
covers:
  - src/routes/org/[orgId]/calendar/bulk/**
  - src/features/calendar/components/Bulk*.svelte
fallback:
  - src/features/calendar/**
---
```

- `area` is one of the headings above.
- `covers` lists the repository files the recipe exercises. A change to any matching file selects the recipe, whatever
  other recipes cover it too. `*` matches within one path segment, `**` across segments, and `[orgId]` is literal.
- `fallback` is optional. It selects the recipe for a matching file no recipe covers, alongside the recipes that cover
  the file's importers. Use it for a feature directory whose files the area's other recipes mostly claim.

When a recipe starts or stops exercising a file, change `covers` in the same edit. `scripts/verification/plan.test.ts`
fails when a `covers` or `fallback` glob matches nothing or a route entry file has no recipe.

After the frontmatter come one user-facing summary and four H2 sections in order: `Sub-features`,
`How to get to it (user POV)`, `Driving it with verify:app`, and `Gotchas`. Keep preconditions, concrete actions,
expected observations, and evidence capture together. Group a journey by what a member is doing, not by a script or one
assertion.
