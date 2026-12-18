---
area: platform
covers:
  - src/features/error-reporting/**
  - src/routes/admin/errors/**
  - src/routes/api/errors/**
  - src/routes/org/[orgId]/api/errors/**
  - src/routes/api/cleanup-old-data/**
  - src/routes/+error.svelte
  - src/hooks.server.ts
  - src/hooks.client.ts
  - src/features/platform-admin/errorTypes.ts
  - src/features/platform-admin/server/error*.server.ts
  - src/lib/errors.ts
  - src/lib/stores/errorReportLedger.ts
  - src/lib/stores/toast.svelte.ts
  - src/lib/server/adapters/clientErrorReports.server.ts
  - src/lib/server/adapters/errorCapture.server.ts
  - src/features/feedback/components/FeedbackModal.svelte
  - src/routes/org/[orgId]/+layout.svelte
---

# Platform Errors: capture, report and resolve

TroopToTask records its own failures. A server failure, a render error, a transport failure or a write the browser could
not confirm becomes one occurrence in an error group. The platform operator reads the groups under `/admin/errors`,
resolves them and sees the Feedback a member sent about one. A member on an Organization page can send that Feedback
from the failure toast.

## Sub-features

- `capture`: a response of 500 or more, an unknown exception, a render error, a transport failure and an unconfirmed
  write each record one occurrence. A 4xx answer (validation, permission, conflict, not found, rate limit) is never
  recorded.
- `reference`: the server generates the error reference and returns it in the `x-error-reference` header. A failure the
  browser alone saw gets its reference from the report endpoint. The reference is a UUID the person can read but not
  edit.
- `toast-report`: on an Organization page a failure toast with a fresh reference carries `Report error` and stays at
  least 15 seconds. The button opens Send Feedback as a Bug Report with the `Error reference` shown read-only. A toast
  without a reference has no button.
- `linked-report`: the saved Feedback carries the reference only when it belongs to the sender. A reference that is
  unknown or someone else's saves the Feedback unlinked, with no error.
- `groups`: occurrences with the same origin, kind, route, method, name, code and message share a group. The page shows
  count, people, last and first seen, the route, a `Browser` badge for browser-reported groups and a link to each linked
  report.
- `resolve`: `Resolve` moves a group to Resolved and writes `error_group.resolved` to Activity. Only a server failure
  recurring reopens it; a browser report of the same failure keeps the group under Resolved and raises its count.
- `budget`: an account may send 30 browser reports an hour, counted across `/api/errors` and `/org/[orgId]/api/errors`.
  Past that the endpoint answers 204 with an empty body and the report is not stored. Server failures are not counted.
- `group-cap`: an account creates at most 20 new browser-reported groups a day. Further new failures from it join one
  group named `ClientReportOverflow`; a failure that already has a group still joins that group. Server failures are
  never capped.
- `states`: a skeleton while the list loads, one `Unable to load Errors` alert with `Retry Errors`, an empty message
  per filter, and a failed Resolve that keeps the row.
- `retention`: occurrences older than 30 days are deleted by the scheduled cleanup, and groups with none left go with
  them.

## How to get to it (user POV)

A member never opens an error page. On an Organization page a failed save shows its usual toast; when the toast offers
`Report error` the member chooses it, adds what they were doing and submits. The operator signs in at aal2, opens Admin
and chooses `Errors` in the sidebar. The page lists Open groups from the last 30 days; `Resolved` lists the others. A
linked report opens its Inbox item.

## Helper controls

Use `calendarConfigure` on `calendar/settings` as the member and `platformReviewer` as the operator
(`$V actor platformReviewer admin`, then choose `Errors`; `actor` has no `admin/errors` destination).

- A real server 5xx on a save: `$V fault arm status-order`, then focus `Reorder Verification Leave` and press ArrowDown.
  The provider answers 503 to `set_status_type_order`, the route answers 500, and the toast reads
  `We couldn't confirm the status order change. The list shows the saved order.` with `Report error`. Restore with
  `$V fault restore`. The group is `Error`, `Server exception`, `PUT /org/[orgId]/api/status-types/order`.
- A save whose reply is lost: `$V fault arm status-order-lost-ack` commits the change and answers 503. The group is
  `RequestFailure`, `Server error`.
- A browser-reported failure: from the `calendar/settings` page, `evaluate_script` a same-origin `fetch` with
  `method: 'PUT'`, `keepalive: true` and a body of 70000 characters to `/org/ORG/api/status-types/order`. Chrome rejects
  it with `TypeError: Failed to fetch` before any request leaves, the page's own fetch wrapper reports it, and the group
  is `TypeError`, `Unconfirmed save`, `Browser`. The network control cannot produce this group: `arm-fail`,
  `arm-reject` and `arm-hold` replace `window.fetch` above the app's wrapper, so the app never sees those failures and
  their toasts carry no `Report error` (observed with `arm-reject` on a bulk Archive).
- A report of its own: `evaluate_script` a same-origin JSON `POST` to `/org/ORG/api/errors` with the body
  `{"kind":"render","routeId":null,"name":"VerifyBudgetError","message":"budget probe alpha"}`. It answers 200 with
  `{"reference":"<uuid>"}`, or 204 with no body past the hourly budget. The group is `VerifyBudgetError`, `Page error`,
  `Browser`, `No route`. The server normalizes digits in a message to `[n]`, so messages that differ only by a number
  share one group; vary words to make distinct groups.
- A 4xx that must not be recorded: `evaluate_script` a same-origin `PUT` with body `{}` to the same endpoint; it answers
  400 and the Errors count does not change.
- `$V network arm-hold-regions|arm-fail-regions PAGE admin-errors-read` holds or fails the streamed list on a filter or
  page change. `$V network arm-fail PAGE admin-errors/resolve` fails the Resolve POST. Restore with `network restore`.

## Driving it with verify:app

Run each journey on a fresh worker or read the counts before and after; groups persist for 30 days.

1. **Server failure to linked report.** As `calendarConfigure` on `calendar/settings`, arm `status-order`, press ArrowDown
   on `Reorder Verification Leave`, then in the same command choose `Report error` within 15 seconds (a snapshot taken
   in a later command finds the toast gone). Expected: the toast shows `Report error`; the dialog `Send Feedback` has
   Category `Bug Report` disabled, the read-only `Error reference` holds a UUID, the message field is labelled
   `What were you doing?` and `Submit` is disabled until text is typed. Submit a unique message. Expected: the dialog
   closes and the operator's Inbox lists the Feedback.
2. **Group on the Errors page.** As `platformReviewer`, choose `Errors`. Expected: `Platform · N open`, one row
   `Error · Server exception` with `Synthetic verification provider fault`, `PUT /org/[orgId]/api/status-types/order`,
   count, people `1 person`, `Just now`, and a `Feedback report from <date>` link to
   `/admin?item=feedback%3AID`. Repeating step 1's failure raises the count and keeps one row.
3. **Resolve and recurrence.** Choose `Resolve Error: Synthetic verification provider fault`. Expected: Open shows
   `No open errors in the last 30 days.`, `Resolved` lists the group, and Activity reads the `error_group.resolved`
   sentence. Trigger the same failure again and reload `Errors`. Expected: the group is Open again with the count raised
   by one.
4. **Browser-reported group.** Send the oversized keepalive `PUT` described above, then reload `Errors`. Expected: a row
   `TypeError · Unconfirmed save · Browser` with `Failed to fetch` and `PUT /org/[orgId]/calendar/settings`, count 1.
   Send the 4xx `PUT` too and require no further row.
5. **Skeleton and load error.** With the page on `Resolved`, `arm-hold-regions PAGE admin-errors-read` and choose
   `Open`. Expected: the header and filter stay, `Loading errors` is announced and the table shows skeleton rows that
   keep the list's height; `release` fills the rows. `arm-fail-regions` and choose `Resolved`. Expected: the alert
   `Unable to load Errors` with `The list could not be loaded. Your filter is unchanged.` and `Retry Errors`; `restore`
   and `Retry Errors` load the list.
6. **Resolve failure.** `arm-fail PAGE admin-errors/resolve`, choose `Resolve`. Expected: the alert
   `Could not resolve this error. Reload before trying again.`, the row stays and no Activity event is written.
7. **Widths.** At 1280, 1000 and 390 the page has no horizontal scroll. At 390 each row stacks: name and badges, the
   message, the route, then `N time(s)`, `N person/people`, last seen and `Resolve`. The toast and the dialog fit the
   viewport at 390 and 900, the dialog's `Submit` above `Cancel` at 390.
8. **A browser report leaves a resolved group resolved.** As `platformReviewer`, resolve the group from journey 4. At
   least 60 seconds after the first send, as `calendarConfigure` send the same oversized keepalive `PUT` again, wait 3
   seconds and reload `Errors` on `Resolved`. Expected: the `TypeError · Unconfirmed save · Browser` group stays under
   Resolved with `2 times` (it read `1 time`), and `Open` does not list it. Journey 3 still reopens its server group.
9. **Hourly budget and daily group cap.** Count the browser reports `calendarConfigure` has sent this hour (journeys 4
   and 8 send one each). Send the rest as the report `POST` above, one `evaluate_script` call per batch of eight, 3.5
   seconds apart and a pause between batches, logging each status. Expected: reports up to the 30th answer 200 with a
   reference, the 31st and later answer 204 with `bodyLength` 0 and no `x-error-reference` header, and after a reload
   the group counts do not move for them. With a message that differs only by a number, reports 3 to 30 make one group at
   `28 times`. To see the cap, repeat as `manager` (its own budget) with 30 distinct word messages: after a reload
   `Errors` lists 20 `VerifyBudgetError` rows at `1 time` and one `ClientReportOverflow · Page error · Browser`
   row, `Further new client failures from this account passed the daily limit`, `No route`, `10 times` for reports 21 to
   30, and the 31st (204) adds nothing.

## Reproducing a reported failure

Start from a sanitized report with only these fields: `origin`, `kind`, `route` (a route template, never a real
identifier), `method` (required for a server failure), `code`, `expected` and `steps` (synthetic). `reproduce` rejects
other fields, concrete identifiers, emails, links and tokens without echoing them. It cannot recognize a real name or
other free-form detail, so write `expected` and `steps` with fixture actors and synthetic names only.

1. Write the report to a file, for example the status-order failure:
   `{"origin":"server","kind":"server_exception","route":"/org/[orgId]/api/status-types/order","method":"PUT","code":null,"expected":"Reordering a status keeps the saved order and shows an error toast.","steps":["As calendarConfigure open calendar/settings","Arm status-order, focus Reorder Verification Leave and press ArrowDown"]}`
2. Run `npm run --silent verify:app -- reproduce REPORT.json`. It is offline and returns the recipes, checks,
   uncertainty, the `expectedGroup` the Errors page should list and a handoff draft. A `BLOCKED` result names what to
   fix.
3. Save the output under `.verification/evidence/verify-trooptotask/<run>/` before driving, so the expectation exists
   first.
4. Launch an owned worker and require `doctor` to return `PASS`. Then drive the steps with the chosen recipe's Helper
   controls.
5. Fill the handoff's Local reproduction section. Record `product failure` only when the real route failed and the
   group matches `expectedGroup`. A report posted straight to `/api/errors` tests the endpoint, and a fabricated event
   alone cannot establish a reproduction.

## Checking for recurrence after a fix

The `Resolved` badge alone does not prove a fix. A repeated browser report raises a resolved group's count and keeps it
under `Resolved`, and a changed message, name or kind on the same route starts a new group. Read both filters as
`platformReviewer` and compare every group on the route and method, not only the original group.

1. **Baseline.** On the worker that will run the fixed build, read `Open` and `Resolved` and note each group on the
   route and method with its count and filter, plus any `ClientReportOverflow` row and its count. Resolve the
   reproduced group so a server recurrence would reopen it. Change the source and `rebuild`; groups survive a
   rebuild. `restart`, `cleanup` and a fresh worker erase them, so after any of those take a new baseline. Stay
   inside 30 days of retention.
2. **Repeat.** Drive the same steps on the fixed build and confirm the action succeeded (the visible result and the
   request status). For a browser failure, wait at least 60 seconds after the last identical report first.
3. **Read for the verdict.** Wait 3 seconds for keepalive reports, then read `Open` and `Resolved` again. Decide from
   this reading:
   - **Recurred** when a group on the route and method reopened, a count rose under either filter, or a new group
     appeared on that route and method.
   - **No recurrence** only when none of those happened, every baseline group is still listed, and step 4 proves
     capture.
   - **Inconclusive** when a baseline group is gone (restart or retention), step 4 leaves no trace (budget spent,
     60-second repeat, or capture broken), a `ClientReportOverflow` count rose for the sending account, or the action
     itself failed. Name the reason.
4. **Prove capture.** After that reading, cause one failure of each origin involved on a different route: a server
   fault such as `$V fault arm calendar-lanes`, then switch a lane off as in [Calendar catalogs](calendar-catalogs.md),
   and for a browser failure the oversized keepalive `PUT` sent from a page on another route, such as `calendar`. A
   browser report carries the page's route, so a probe from the reviewed page would land on the reviewed group. Read
   again: each control must raise a count or add a group, and the reviewed groups must not move.
5. Fill the handoff's Local fix evidence with the before and after rows, the capture controls and the verdict.

Post-release status stays `Unknown` unless someone supplies sanitized observations: the release window, the route and
method, group counts and filters before and after the release, and comparable activity on that route (for example, how
often members used it in each window). Record these as supplied, not verified. Without comparable activity, zero new
occurrences means little; say so. Do not read production data, close issues or set up alerts from this work.

## Gotchas

- The toast lasts 15 seconds. A fault armed, triggered, snapshotted and clicked in separate commands loses it; chain the
  trigger and the click.
- The Errors link and the toast button need a reference noted in the last 3 seconds. A failure whose report is still
  being sent shows `Attaching error details...` in the dialog until it settles.
- Journeys that send browser reports share the sending account's 30-per-hour budget; plan them in one session and
  count what is spent, because a report past the budget answers 204 and silently stores nothing. A fresh worker starts
  every account at 30. Use a second account (`manager`) for a clean budget.
- The page reports the same failure once per 60 seconds: a repeat of the same name, message and route inside that window
  never reaches the server and changes no count. Wait out the minute before resending in journey 8.
- A separate per-address limit answers 429 `{"error":"Too many requests"}` to more than 20 report `POST`s a minute,
  before the endpoint runs; such a request is not stored and does not spend the hourly budget. Pace requests at 3.5
  seconds. An `evaluate_script` that runs for about 45 seconds or more can end `INCONCLUSIVE` while the page keeps
  sending, so keep each call to eight requests and read the counts from `Errors`.
- `restart` clears groups; `clean-seeds` does not touch them. Feedback sent through the UI stays until a restart.
- The operator's clock and the database share the host clock. A group seeded hours earlier reads `6 hr ago`.
- Occurrence retention is a scheduled cleanup, not a page action; the cleanup route test and the SQL test own it.
