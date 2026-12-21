---
area: shell
covers:
  - src/app.html
  - src/hooks.server.ts
  - src/service-worker/**
  - static/offline.html
  - static/manifest.webmanifest
  - static/icons/**
  - package.json
  - package-lock.json
  - vite.config.ts
  - src/routes/+layout.svelte
  - src/routes/org/[orgId]/+layout.svelte
  - src/routes/org/[orgId]/+layout.server.ts
  - src/routes/org/[orgId]/+error.svelte
  - src/routes/org/[orgId]/WorkspaceAccessRestricted.svelte
  - src/routes/org/[orgId]/WorkspaceFeatureOff.svelte
  - src/routes/org/[orgId]/WorkspaceLoadError.svelte
  - src/routes/org/[orgId]/rootOrgLayoutLoad.server.ts
  - src/routes/org/[orgId]/setupEntryLoad.server.ts
  - src/routes/org/[orgId]/whats-new/**
  - src/routes/org/[orgId]/api/app-shell-chrome/**
  - src/routes/org/[orgId]/api/user-preferences/**
  - src/features/app-shell/components/AppShell.svelte
  - src/features/app-shell/components/AppShellHeader.svelte
  - src/features/app-shell/components/Phone*.svelte
  - src/features/app-shell/components/orgNavigation.ts
  - src/features/app-shell/appShellContext.ts
  - src/features/app-shell/appShellProvider.server.ts
  - src/features/app-shell/appShellRead.server.ts
  - src/features/identity/accountPreferences*
  - src/features/identity/AccountPreferencesProvider.svelte
  - src/features/training/components/TrainingPageView.svelte
  - src/features/training/contexts/TrainingPageContext.svelte.ts
  - src/lib/components/ui/sidebar/**
  - src/lib/components/ui/command/**
  - src/lib/components/ui/sonner/UpdateAvailableNotice.svelte
  - src/lib/stores/theme.svelte.ts
  - src/lib/stores/core/lifetime.svelte.ts
  - src/lib/utils/sameUrlLinkClick.ts
  - src/env.ts
fallback:
  - src/features/app-shell/**
---

# App shell and saved preferences

A member reaches authorized screens while optional header content loads separately, sees a navigation click take effect
before the next page arrives, and their Calendar and Training choices persist for their own user and Organization without resetting a newer selection.

## Sub-features

- `theme-persistence`: an explicit header theme choice persists after reload and wins over the system preference. Shared
  UI and toasts follow that selected theme.
- `first-paint`: authorized navigation and the current screen are usable before the notification count and the
  Organization-switcher reply settle. The Organization layout streams the count with the page, so a cold load sends no
  `app-shell-chrome?part=notification-count` request. A failed count leaves the bell unnumbered and retries when the bell
  opens.
- `pending-navigation`: a sidebar or tab click marks its target current at once, before the next page commits, and a thin
  `Loading page` progress bar appears across the top after 150 ms until it does. A navigation that is cancelled or
  superseded returns the mark to the page that is showing. It behaves the same collapsed and on the phone tab bar.
- `optional-chrome`: a failed optional read leaves the screen, the account name card and its menu (More on a phone)
  and permitted navigation usable; explicit switcher close/reopen retries without a request loop; a fresh load recovers
  other optional reads.
- `update-notice`: when a new deployment is live, one persistent top-center toast offers `Refresh` and `Later` on every
  page, including sign-in and admin. The next in-app link then loads as a full document, but never past an unsaved-work
  guard.
- `person-search`: Cmd/Ctrl+K and the `Find a person` header button (icon-only below 768 px) open a palette of the
  viewer's active people in scope. Rank and name words match in any order, selecting one opens their record, and Back
  closes the palette. A member who cannot see Personnel gets neither the button nor the shortcut.
- `training-preferences`: Group, saved View, matrix mode and Display choices update loaded data immediately;
  preference-only saves cause no Training workspace request or loading reset.
- `deleted-selection`: a saved Group or View that someone else deleted is cleared on the next visit and the full matrix
  opens.
- `pending-preferences`: edits within the debounce window and while an earlier save is held preserve the latest
  Group/View after settlement, navigation and full reload.
- `concurrent-preferences`: separate requests for the same user/Organization preserve disjoint fields, including initial
  creation; repeated conflicts fail visibly rather than silently overwriting another saved field.
- `save-failure`: failed persistence remains visible; retry does not lose an unrelated pending field or silently claim
  persistence.
- `calendar-preferences`: Display options save and reload independently of Training preferences.
- `scope-lifetime`: admitted account, Organization and stable sign-in session own one shell, modal and preference
  lifetime. A/B or new actors/sessions retire old responses, drafts and unsent saves; same-scope navigation and token
  refresh preserve newer local intent.
- `shell-modals`: leave confirmation and Feedback/What's New visibility reset on scope replacement. What's New is
  per-account, supports manual reopening and still closes when browser storage is unavailable.
- `mobile-navigation`: a phone has no sidebar or drawer. A bottom tab bar named `Main` holds Dashboard, Calendar,
  Personnel and Training (only the areas the viewer can open) and `More`. `More` is current on any other screen. Its
  bottom sheet lists the remaining areas and Calendar's sub-items, the unit switcher and `Unit settings`, `Help`,
  the theme and `Resume setup`, and the account actions. Navigating closes it; Escape or a swipe down closes it and
  returns focus to `More`; a modified new-tab click on a link leaves it open. Collapsed desktop navigation retains its
  tooltips. A phone on its side (touch, at most 500px tall and at least 560px wide) holds the same tabs as a 72 px column on the
  left edge, inside the left inset, so the page gets the bar's height back. An upright phone whose keyboard shrinks
  the viewport (390x380, 360x300 touch) keeps the bottom bar, and so does 559x380; 560x380 gets the column. Nothing
  else about the tabs changes, and a screen without the tab bar reserves no rail space.
- `phone-header`: a phone's header is one 56 px bar: a back link (`Back to <parent>`) on every screen below an area
  root, the screen or record title, then Find a person and Notifications. It shows no breadcrumb, sidebar, theme or
  Help button.
- `tablet-rail`: a touch screen from 768 to 1199 px wide starts with the sidebar as the icon rail, in the server HTML
  too. Toggle Sidebar, the rail edge and Ctrl+B open and close it for as long as the page stays loaded and never write
  `sidebar:state`. A mouse screen of any width keeps the saved preference.
- `section-navigation`: Calendar lists `Events & Taskings` and `Duty planner` as always-open sub-items. Each stays
  current on its own routes, including detail pages, and Calendar then reads as their parent. Collapsed to icons, the
  sub-items hide and the Calendar icon carries the current page. On a phone `More` lists them under Areas.
- `sidebar-preference`: the desktop sidebar's collapsed or expanded state is saved in the year-long `sidebar:state`
  cookie and read by the Organization layout, so the server-rendered first paint already matches after a reload.
  Phones have no sidebar, and the touch-tablet rail ignores the cookie.
- `sidebar-slide`: Toggle Sidebar slides the sidebar and the content beside it together in 125 ms. Reduced motion, page
  load and navigation never animate it.
- `installable-app`: the app can be added to a phone's home screen and opens full screen. A service worker serves only
  `offline.html` when a page load fails, and the device keeps no personnel data or signed-in page.
- `admission`: a nonmember cannot read shell data or save another Organization's preferences; the server derives the
  actor rather than trusting body IDs.
- `provider-self-scope`: preferences and Getting Started progress belong to the caller in a current Organization
  membership; ordinary administrators cannot read another user's choices, and removed membership hides historical self
  rows without deleting them.

## How to get to it (user POV)

Sign in normally and choose Training or Calendar in the app navigation. Training has Group, saved View and matrix-view
controls. Training's `Display` menu has `Color every status`, `Only Soldiers needing action` and `Current cells show`
with `Date`, `Check mark` and `Blank`. Calendar's `Display` menu contains Show Status Text and Show Personnel Roles,
and Show Onboarding when onboarding Personnel exist; when the row folds, `Display` moves into `More Calendar controls` as a submenu. Use the
sidebar's Switch unit menu and the account name card at its foot, which opens the account menu (Account, What's
new, Send feedback, Sign out), for scope/session changes. On a phone, open `More`: `Switch unit` expands the units in
place, and Account, What's new, Send feedback and Sign out are rows at its foot.

## Driving it with verify:app

### Helper controls

Shell and preference verification uses the [shell/preference recipe](shell-preferences.md). `preferences ROLE orgA|orgB`
reads only the named synthetic user's saved preference rows.
`network arm-observe|arm-fail|arm-hold|arm-hold-fail PAGE user-preferences` binds the exact same-origin A PATCH using
its Organization UUID, as the Calendar/Training savers do; it records only known preference fields.
`shell-notification-count` and `shell-organization-switcher` use the canonical Organization route segment and support
observation, failure and hold for their exact GET/query part, installing before an automatic reload. A cold load no
longer sends the count GET, so `shell-notification-count` reaches only the bell's retry after a failed count and the
refresh that Account → Notifications asks for. Restore every
control. These browser controls establish client scheduling/recovery and do not establish real provider failures.
`server-source arm user_org_preferences fail-hard` separately injects one synthetic provider-read 500 in the owned app
process. Use it for first-paint fallback, strict save/read failure and Organization export failure proof. Restore the
control before retry.

### Journey

Preconditions: launch and doctor pass on the owned worker. Use `$V actor trainingSwitch training` for A/B Training,
`trainingOperate` for an independent A user, `trainingForeign` for B-only denial, and `$V actor calendarSwitch calendar`
for Calendar. `$V fixture` supplies exact Group/View and Organization IDs. Keep native snapshots, screenshots,
preference PATCH/request observations and `$V preferences ROLE orgA|orgB` reads together. Privileged readback is
distinct from ordinary UI or authorization proof.

1. Record a fresh Training snapshot and initial `$V preferences trainingSwitch orgA` and `orgB`. Use
   `$V network arm-observe PAGE user-preferences`; choose Focus View and Alpha from fresh native snapshots. The filtered
   matrix must update immediately. Save network state and native `list_network_requests` before/after; require
   successful PATCH, no subsequent Training `__data.json` workspace navigation caused solely by that save, and no
   loading reset. Also record the original Training Display choices. Toggle `Color every status`, capture its immediate
   matrix change and successful PATCH, then reload and verify the choice. Repeat with `Only Soldiers needing action`;
   turn it off before checking current-cell marks. Choose `Current cells show` → `Check mark` and `Blank` in turn,
   requiring Able's current cell to change immediately and each choice to survive reload. Compare `matrixColorAll`,
   `matrixNeedsActionOnly` and `matrixCurrentMark` in `$V preferences trainingSwitch orgA`; the network hook
   records them under `preferencePatch`, and reload removes that hook. Confirm B retains its own
   choices, then return to A, restore its original Display values and verify readback. Reload and compare visible
   choices and exact saved IDs. Restore the control.
2. Arm `$V network arm-hold PAGE user-preferences`, change only View, and require state to report the real PATCH `200`
   held after dispatch. While it remains held, change Group and matrix mode. Capture the immediate latest visible
   choices and saved first-patch rows. Before releasing, visit Reports and return to Training through native navigation;
   the newer Group/View/matrix choice must remain visible while the first response is still held. Record requests caused
   by those explicit navigations separately. Release, record subsequent PATCHes and requests, then capture after
   settlement, navigation away/back and full reload. Latest choices must survive all three. Repeat with both fields
   changed within one debounce interval using ordinary visible controls; distinguish this from edits made after the
   first PATCH was dispatched. Never call context setters directly.
3. Arm `arm-fail` on `user-preferences`, change a filter, and capture error feedback plus unchanged saved values.
   Restore and explicitly choose the desired filter again; require saved rows and reload to agree. A synthetic 503 is
   client recovery proof, not a real database outage. `arm-hold-fail` holds a failure before provider dispatch and
   permits Organization/session lifetime checks. It must leave persistence unchanged.
4. With a real A PATCH held, switch to B through the visible switcher. Record B's route, filters and exact A/B rows
   before release. Release A, then require B state and feedback to remain scoped to B. Return to A and reload to inspect
   the actual A saved choices. Repeat pending failure with `arm-hold-fail` and sign out via the sidebar name card → Sign
   out in the account menu; require the public landing page without app navigation or stale save feedback. This ordinary
   POST/logout performs full-document navigation and destroys the control; a false `release` afterward does not
   establish a delivered late-session response. Retain that same-document lifetime case as lower-level or unavailable
   proof. A fresh login as another synthetic user must start from that user's rows. Use one browser context for actual
   sign-out, and label separate-context user reads accurately.
5. Use `dashboardSwitch`, which has both Training and Calendar lanes in A/B. Establish nondefault Training choices
   visibly before following Calendar. Record original Display values and those Training sentinel preferences. Toggle a
   Display preference with `user-preferences` observation, inspect saved rows and reload. Training fields must be
   unchanged. Switch A→B→A and confirm each Organization's own Display values. Restore the original Training and
   Calendar values through the UI and verify readback. `calendarSwitch` can separately exercise Calendar but has no
   Training lane/sentinel.
6. Clear resource timings and reload as `notificationMember` after `$V seed communications`. The bell reads
   `24 unread notifications` and `performance.getEntriesByType('resource')` holds no `part=notification-count` entry.
   No owned control fails the streamed count: the count query filters with `or`, which `server-source` cannot match.
   `rootOrgLayoutLoad.server.test.ts` proves a failed read streams `null`, and `AppShellHeader.test.ts` proves the bell
   then stays unnumbered and retries when opened; mark that path source-mapped. `arm-fail` the
   `shell-organization-switcher` part and explicitly open Switch unit to dispatch the lazy switcher GET. The page must
   remain usable; restore the control, close/reopen Switch unit and require both choices without a request loop. This
   control isolates the exact A GET part; it does not prove provider-source failure or first-paint server timing.
7. As `trainingForeign`, use read-only authenticated fetch on the signed-in owned page to request A shell chrome, and
   separately submit an ordinary A preference PATCH with an explicit harmless filter. Require denied 403/404 and
   unchanged A/B user rows. Keep direct HTTP actions distinct from native interaction.

8. For server-read failure, arm `$V server-source arm user_org_preferences fail-hard` before an ordinary reload. The
   shell must remain usable with display defaults, while actual saved preferences stay unchanged. Restore and reload to
   recover saved choices. Separately arm the same control on the already-loaded Training page, then change a visible
   filter: the preference PATCH must fail when its merge read fails, with visible feedback and unchanged saved fields.
   Restore and explicitly retry. For Organization export failure, open Settings › Exports as `orgAdmin`, arm the same
   control last and choose Export JSON at once: expect the alert `JSON export failed. Please try again.`, a new failed
   `data_exports` row and no captured download. Restore, choose Export JSON again: expect a JSON download whose
   `organizationSetup` section holds the saved setup answers, a new completed row and no alert. These controls return
   one marked synthetic provider 500 before dispatch; they establish application handling of that response, not a
   production outage or database-policy failure.

9. Separately labeled ordinary HTTP/provider concurrency proof: arm `$V server-source arm user_org_preferences hold` on
   a signed-in owned page, start one preference PATCH and wait for source state `phase: held` with real GET 200. The
   control holds the already-fetched database snapshot. Complete a second same-user/Organization PATCH changing a
   disjoint field, then release the first and await both responses. Require both fields in ordinary response/readback
   and after reload. Repeat for different fields within Calendar and for initially absent preferences using another
   synthetic user. No direct app-context mutation or privileged save is allowed. Existing-row writes compare the exact
   raw JSON snapshot in the database; initial inserts ignore duplicate rows. A collision rereads/merges only the
   caller's patch, for at most three total attempts; exhaustion returns HTTP 409 and does not audit success. Same-field
   saves use the last successful database write. Keep this separate from native edits and direct RLS proof.

10. With `notificationSwitch` and communications seeds, hold a real A single-read PUT, then switch to B through the
    visible switcher and mark B's own unread notification read. B's badge drops at once; releasing A must not change it. For the lazy
    switcher, exercise a held A reply through A→B→A using native history, then require the current instance's own
    choices/loading. Separate lower-level tests own precise same-document actor/session replacement where native
    sign-out destroys hooks.
11. At 390x844x3 `mobile,touch` as `manager`, require the `Main` tab bar and no `Toggle Sidebar`. Tap each tab and
    require `aria-current=page` on it alone and its title in the header. Choose `More`: the button reads expanded and
    the sheet is titled `More`. Press Escape and require settled closure with focus on `More`; reopen, drag the sheet's
    grabber down and require the same. `manager` has only the Personnel lane, so require no `Evaluations`,
    `Events & Taskings` or `Duty planner` in the sheet. As `orgOwner`, choose `Evaluations` there and require the sheet
    closed, that screen open and `More` current. `Duty planner` chosen there marks `Calendar` instead. Require every
    tab, More row and the back link to be at least 44 px tall. Admin has its own `Menu` and no Sidebar, so
    [shared UI](shared-ui.md) covers it. As `orgOwner` at 844x390 and 667x375 `mobile,touch`, with `--safe-left` and
    `--safe-right` set to 47px on `<html>`, require `[data-phone-tab-bar]` to be a column from the top to the
    bottom of the screen, 72 px wide plus the left inset, with all five tabs at least 44 px tall, and `<main>` to start
    at its right edge. Require `--tab-bar-height` to read 0px and the page to reach the bottom of the screen. At 200%
    text (`<html>` font size `200%`) at 667x375 and 844x390 all five tabs fit with the current one
    (`Training`, and `More` on Unit settings) in view and every icon 22 px; the column is wider, the tabs are not
    taller. At 568x320 with 200% text, and at 844x190 (a landscape keyboard), the column scrolls. Require every tab to
    stay at least 44 px tall there too, and the current tab is in view on load, after a
    client-side navigation and when the height changes, with the page's scroll position and the focused field
    unchanged. With `--safe-bottom` set to 21px on `<html>`, the bottom of the current tab also stays 21 px above the
    bottom of the screen. At 390x380 and 360x300 touch with the Personnel search focused and `Able` typed, require the bottom bar,
    the input still focused with the same text and caret, and the same after returning to 390x844. Rotate to 390x844 and back; the scroll position and an open `More`
    sheet survive. On `/org/new` require `--nav-rail-width` 0px.
12. Open Leave Unit as a nonowner, enter YES and cancel without dispatching. Open it again then replace
    Organization through native history; old confirmation cannot remain armed. Open What's New manually, close and
    reload to check the account's last-seen behavior. Keep auto-open timing after Dashboard readiness and failures of
    optional storage distinct from persisted provider state. These paths share the shell's scope; no pathname key or
    global modal bit is permitted.

13. **App frame, error boundaries and restricted workspaces.** As `manager` on Personnel, capture the frame at 1280x800
    light and dark and 390x844 light and dark. Desktop holds the header breadcrumb (`Current section`), Toggle
    Sidebar, Toggle theme, Notifications, Switch unit and the account name card (rank and name, or the email, over
    `Your account`; initials with the name as a tooltip when the sidebar is collapsed), plus the sidebar navigation.
    The phone holds the title, Find a person, Notifications and the tab bar. Both hold Skip to main
    content (first Tab stop at both widths, before an announcement banner, visible above the sidebar, which moves focus
    to main). At 390x844 with `seed bulk-501` and `seed communications`, drag Personnel up:
    `document.scrollingElement.scrollTop` grows, the header stays at y=0, and the announcement, first in `main`, scrolls
    away. Open a record and go Back: the roster returns within 100px of where it was. Repeat the drag at 844x390 with
    touch, where the phone layout applies too. Scrolled down there, tap each header control and close what it opens:
    `scrollTop` does not change. No content paints over the header, and the page ends where the app shell ends, also on
    the Training and Critical Tasks matrices. Back to a page that has since become shorter shows the header and content, with no blank space after the content once it has loaded. To test insets, set `--safe-top` and `--safe-bottom` on `<html>`, because
    headless Chromium reports 0 for `env()`. Follow a desktop breadcrumb link, then a phone back link, and require the
    parent page. Choose the name card (`<name>, account menu`): it
    opens the account menu with a header label (rank and name, the email under it when it differs, then
    `Member · <unit>`) and the items Account, What's new, Send feedback and Sign out, plus Turn on two-factor for an
    account without a verified factor ([identity recovery](identity-recovery-security.md) step 8 owns that item). Enter
    or Space on the card opens it with focus on Account, the arrows wrap, Home and End jump, and Escape closes it with
    focus back on the card. With the sidebar collapsed the card shows initials and the menu opens to its side. Account
    opens `/org/ORG/account/profile` inside the frame with the card marked current and the breadcrumb
    `Account › Profile`; the account nav holds Profile, Sign-in & security, Notifications and Feedback, with Sign out below them. From the
    menu, What's new opens the dialog with its title, keeps focus inside, and Got it closes it with focus returned to
    the card. Send feedback opens its dialog; Tab through Category and Message, and Cancel with focus returned to the
    card. At 390x844 the account nav becomes tabs with only a Sign out row under them. Open `More`: its Account section
    shows the name, the email when it differs and `Member · <unit>`, then the same actions; What's new and Send
    feedback close the sheet and open their dialogs.
    Then open `/no-such-page` signed in (root `+error`: `404`, the not-found message and Go Home, which links to `/dashboard` and so lands in the last
    Organization; signed out it redirects to sign-in). An unmatched path under an Organization also renders the root `+error`, because SvelteKit
    uses the root boundary when no route matches. The Organization `+error` needs an error thrown by a matched
    Organization route: as `manager`, who has no Onboarding lane, open `/org/ORG_A/onboarding` for HTTP 403 and the
    same `Access Restricted` page as below, reading `You don't have access to open this page.` and naming the
    Organization's owners and admins, inside the app frame. Follow each button. For
    `WorkspaceAccessRestricted`, use `$V actor ictViewer personnel` (no Personnel lane): `Access Restricted` naming `Personnel View`
    access and the Organization's owners and admins as who can grant it, the sidebar without Personnel, and the frame
    still usable. Follow `Back to <Organization> home`: it opens the Organization Home. Capture each error and restricted screen at
    1280x800 light and 390x844 dark.
14. **Toast stacking on a phone.** At 390x844 as `manager`, open `More`, choose Send feedback (the sheet closes and
    the dialog opens), submit a unique General Feedback message and capture immediately with `$V feedback arm PAGE`
    armed. The success toast must render above every open layer, clear the tab bar (on its side, the rail) and stay readable and dismissible. Record the toast's bounding box, and with read-only `evaluate_script` the computed
    `z-index`/`position` of `[data-sonner-toaster]`, `document.body`'s `pointer-events`, and `document.elementFromPoint`
    at the toast's center. Click Close toast natively within about two seconds and read the toast's `data-removed`;
    press Alt+T and read `document.activeElement`. Compare with the same toast at 1280 width from the header Send
    feedback button. Read back the stored row with `$V communications manager`.
15. **Overlay layering.** What's new and Send feedback open from More or the account menu, so their dialog must be the
    top, interactive layer: record `elementFromPoint` at Cancel's centre, close it and require focus back on `More` or
    the card. Leave unit opens from the Profile page. As a non-owner (`viewer`), load Account → Profile at
    1280x800 and resize to 390x844 without reloading. Choose Leave unit: the Leave Unit dialog must be the top,
    interactive layer. Record `elementFromPoint` at Cancel's centre with read-only `evaluate_script`; a native Cancel
    click must close it and return focus to Leave unit. Then run `$V seed communications` and reload. The announcement
    banner must draw below the More sheet's overlay at 390 and below a dialog's overlay at 1280, including What's New's top edge
    and Close. At 390 it is part of the page, so scroll to the top to reach Dismiss. It must stay above the desktop sidebar at 1280 with the `below-banner` offset, and its Dismiss must be
    reachable when no modal is open. While a modal is open, `body` has `pointer-events: none`, so the banner is never a
    hit target. Judge its paint order from the screenshot. Run `clean-seeds` afterwards.

16. **Section sub-items.** As `calendarConfigure` at 1440x900, open `calendar/taskings`. The sidebar shows
    `Events & Taskings` and `Duty planner` indented under `Calendar`. `Events & Taskings` is highlighted with
    `aria-current="page"`. `Calendar` has no highlight and no `aria-current`, only medium weight. The breadcrumb reads
    `Verification Organization A › Calendar › Events & Taskings`, and it reads the same on a Tasking detail and an Event
    detail page, where `Events & Taskings` stays current. On `calendar/assignments` `Duty planner` is current and the
    breadcrumb ends `Duty planner`. On `calendar` and `calendar/reports` Calendar itself is highlighted. Collapse Toggle
    Sidebar on a Tasking page: the sub-items disappear and the Calendar icon is highlighted, with the tooltip
    `Calendar`. At 390x844 open `More`: Areas lists the sub-items with the same current item, and choosing
    `Duty planner` closes it. As `calendarView` only `Events & Taskings` appears. With `Events & Taskings` switched off,
    only `Duty planner` appears for `calendarConfigure`.
17. **Sidebar slide.** As `calendarConfigure` at 1440x900 on `calendar`, start a read-only frame sampler with
    `evaluate_script` and the function
    `() => { const q = (s) => document.querySelector(s); const out = (window.__slide = []); const t0 = performance.now(); const tick = () => { out.push([Math.round(performance.now() - t0), q('[data-slot=sidebar-gap]').getBoundingClientRect().width, q('[data-slot=sidebar-inset]').getBoundingClientRect().left]); if (performance.now() - t0 < 4000) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }`,
    then click the header's `Toggle Sidebar` by its snapshot UID (the sidebar rail carries the same name) and read
    `window.__slide` after three seconds. Expected: the gap width falls from 256 to 64 (the 48 px icon rail and 8 px of
    frame each side) through about eight intermediate frames over about 125 ms, easing out. From the first collapsing
    sample the content's left edge is the gap width plus 8, the frame beside the collapsed rail, and it rests at 72.
    Expanding again rises from 64 to 256 the same way with the left edge equal to the gap width. The sidebar and the
    frame around the content are the chrome black in both themes. Reload and read
    `performance.getEntriesByType('layout-shift')`: no entry. Choose another sidebar link with the sampler running,
    expanded and collapsed: the width never changes.
    Native `emulate` cannot set reduced motion, so read the `(prefers-reduced-motion: reduce)` rule from
    `document.styleSheets`: it sets `transition-duration: 0.01ms !important` on every element.

Direct SQL proof uses the canonical `python3 scripts/ci/database.py` runner under the repository's Node version, which
owns fresh disposable projects and disables seeds. Its `account_preferences_rls.sql` contract exercises ordinary
database roles for both tables, including no-feature-grant self actions, forged actor/Organization mutations,
multi-membership, removal and anonymous callers. The populated `account_preferences_scope_before/after.sql` fixtures
also prove that tightening progress scope preserves saved rows, JSON, timestamps and unaffected enforcement objects.
This is provider/database proof, distinct from the native and HTTP steps above. `is_org_member` checks membership
existence; fresh user/Organization suspension admission remains an independent HTTP boundary, and this contract does not
claim direct-provider suspension denial.

For theme work, run the [shared theme and viewport pass](shared-ui.md#theme-and-viewport). Toggle the visible header
control (on a phone, the theme row in `More`), reload and verify the same theme through the document attribute, saved
browser preference and visible shell.
System-preference emulation must not replace the explicit choice.

Restore every control before reload or cleanup. Restore original preferences with native controls and verify exact rows.

18. **Find a person.** As `manager` at 1280x800 on Personnel, clear resource timings, press Control+K and require the
    `Find a person` dialog with Able, Baker and Unassigned listed and exactly one `/api/personnel` request. Type
    `Able, SPC` and `spc` then `able` in turn: typing sends no request, `Able, SPC` leaves only Able, and a word that
    matches nothing shows `No people found.`. Press Enter on Able: the dialog closes and the Able record opens. Press
    browser Back: Personnel (heading `Personnel`, not the record) returns with no dialog. Open the palette from the
    `Find a person` button, press browser Back and require the dialog gone on the same URL; press Control+K then Escape
    and require the same. Control+Alt+K and Control+Shift+K do nothing. At 390x844 the header shows an icon-only
    `Find a person` button beside Notifications, the dialog fits (16 px gutters) with no horizontal scroll, and the same search
    opens a record. Repeat the palette in dark theme. As `scoped`, open the palette: only the in-scope Person (Able)
    is listed, and an authenticated `fetch` of `/org/ORG/api/personnel` returns that one entry with no Baker, Unassigned
    or Organization B Person. `notificationMember` (no Personnel lane) shows no button. Failure and slow-load states are
    component-tested, since no network hook targets this endpoint.

19. **Pending navigation.** As `manager` on Personnel at 1280x800, start a read-only `evaluate_script` sampler that
    records, on every animation frame, the text of `[data-sidebar=content] a[aria-current=page]`, whether a
    `progressbar` named `Loading page` exists and `location.pathname`. Arm `$V network arm-hold PAGE dashboard-page`,
    click the sidebar's Dashboard by snapshot UID, wait a second, screenshot, then `release`. Expected: Dashboard is
    current while the URL is still Personnel, the bar appears about 150 ms later as a 2 px line across the top, and both
    settle when Dashboard commits. Repeat, but click Personnel while Dashboard is held: Personnel is current again and
    the bar goes. Repeat collapsed (Toggle Sidebar), and at 390x844 from the tab bar, where the sampler reads
    `[data-phone-tab-bar] a[aria-current=page]`. A link preloads its data when the pointer reaches it, so arm the hold
    before moving there, or the click has nothing to wait for. Native `emulate` network
    throttling is refused while the worker blocks outside requests, which is why the hold stands in for a slow link.
20. **Saved filter deleted by someone else.** As `trainingSwitch` on Training, choose the Focus View in
    `Training view filter`. As `trainingConfigure`, delete that view through More's `Manage views`. Reload
    `trainingSwitch`: the matrix opens on `All trainings`, with no `500` page and no console error, and
    `$V preferences trainingSwitch orgA` reads `selectedViewId` null. Repeat with `Training group filter`: as `manager`,
    add a Group in `Manage Groups`, choose it as `trainingSwitch`, delete it as `manager`, then open Training from the
    Dashboard. The filter reads `Group: All`, every row shows and `selectedGroupId` is null. `restart` the worker before
    another recipe needs the seeded view.

21. **Back and titles.** At 390x844x3 `mobile,touch` as `orgOwner` and again at 360x780x3, walk every Organization
    screen. Each shows one 56 px header with its own title and, below an area root, `Back to <parent>`. Open an Event,
    a Tasking, a duty roster, a Person and a Person's Critical Tasks: the header names the record once it has loaded.
    Choose back and require the parent. A long title truncates and the header never scrolls sideways. At 360 wide,
    rename a Person to `Maximilian` `Rodriguez` through `Edit` and open them (the address changes with the name).
    The title reads `Rodriguez, Maximilian` whole beside only the arrow: the link keeps its `Back to Personnel` name and
    stays 44 px high. A name as long as `Rodriguez-Hernandez` truncates with an ellipsis even beside the arrow, and the
    page never scrolls sideways. A short name such as `Baker, Synthetic` keeps `Personnel` beside the arrow. Rename the
    Person back afterwards.
22. **Tablet rail.** As `manager` at 820x1180x2 and 1024x768x2 `mobile,touch`, record `document.cookie`, require the
    icon rail (`[data-slot=sidebar-container]`, 66 px with its padding) on the first paint after a reload and the content
    at least 730 px wide at 820. Toggle Sidebar, the rail edge and Control+B each open and close it. Leave it open,
    follow a link and require it still open. Reload: the rail is back. `sidebar:state` never changes. At 1100x800
    without `touch` the sidebar follows the cookie as before.

### Browser bar color

Below 768px, the active `theme-color` tag (the first one whose `media` matches) must equal the background painted at the
top of the page. Wider screens are dark along only part of the top edge (the app frame from 768px, `/admin` and the
sign-in shell from 1024px), so there the tag follows the theme or page and is not compared with a pixel. Read `/` and
`/auth/login` in a signed-out context: `new_page` with a new `isolatedContext`.

1. On Dashboard, `/` and `/auth/login`, with the theme stored as light, stored as dark, and unset under each emulated
   color scheme, read the active tag and the background at `elementFromPoint(innerWidth / 2, 1)`. When that element is
   transparent, read its nearest painted ancestor. Inside the app both follow the theme. On the public and sign-in
   pages, and on `/admin` at phone size, both are dark.
2. Read once before hydration (an `initScript` that samples at `DOMContentLoaded`), once after it, and after in-app link
   navigation from a public page to Dashboard and back. On Dashboard, read again after `Toggle theme` (More's theme row
   on a phone). `/` and
   `/auth/login` have no theme control, so set `localStorage.theme` with `evaluate_script` and reload.
3. Reload Dashboard with an `initScript` that makes `Storage.prototype.getItem` and `setItem` throw. The page and the
   tag must agree, and `Toggle theme` must still switch both until the next full load. On `/auth/login`, reload the same
   way and check only that the tag and the top are dark.
4. On `/admin` with the light theme, resize across 1024px both ways without navigating. The tag is dark below 1024px,
   where the phone header shows, and light from 1024px up.

### Installable app and offline page

The owned app is a production build, so its worker registers on the first load and controls pages from the next load.
Use a phone-size page (390 x 844) as `orgOwner` and reload once before reading anything.

1. `evaluate_script` on Dashboard: `navigator.serviceWorker.getRegistrations()` returns one registration with scope
   `<origin>/`, `active.state` `activated`, script `<origin>/service-worker.js`, and `navigationPreload.getState()`
   `{enabled: true}`. `navigator.serviceWorker.controller` is set. `caches.keys()` is one name, `offline-<version>`, and
   its only entry is `/offline.html` (`text/html;charset=utf-8`, 60,248 bytes).
2. Open Personnel, a Personnel record, Training and Calendar by tapping the tab bar and again by URL. Read Cache Storage
   again. It must still hold only `/offline.html`: no `/api` or `/org/` URL and no server-rendered page.
3. Read `link[rel=manifest]`. `fetch` of it returns `application/manifest+json` with `display` `standalone`, `start_url`
   `/dashboard`, and three icons. Each icon URL returns 200 and decodes at its declared size (192, 512, and 512 with
   `purpose` `maskable`). The `theme-color` tags and the `apple-touch-icon` are the ones in `src/app.html`; the
   standalone meta tags `mobile-web-app-capable`, `apple-mobile-web-app-capable` and
   `apple-mobile-web-app-status-bar-style` are present.
4. Open `/offline.html` directly at phone size under light and dark `emulate` color schemes. It shows the T logo,
   `No connection`, the sentence `TroopToTask couldn’t load this page. Check your Wi-Fi or mobile signal, then try again.` and a
   `Try again` link, names no person or unit, and its only request is the browser's `favicon.ico`. Dark paints the app's
   dark background.
5. Sign out from More, then press Back. The browser shows Sign in with the original path in `next`, never the roster
   from before. Signed-in responses carry `Cache-Control: private, no-store` unless the route set its own.
6. Add a status from Calendar's Agenda (`Add status for 16 Dec`) with the worker active. The save returns 200 and the
   status shows again after reload.
7. Download Export JSON from Settings, Exports, with `export arm` and `network arm-observe PAGE export`. The request
   returns 200 with `application/json` and an attachment filename, and the saved file holds the Organization's
   sections.
8. Change the source, then `rebuild`. Each rebuild leaves one cache named for the new build and deletes the old one. The
   worker is `activated` after the reload. Then run the Update notice below with the worker active: the toast still
   appears.

Not drivable here: a page load with no network. `verify:app` refuses `emulate` `networkConditions` while network
blocking is configured, and it refuses every tool call once the owned app process exits. Record the offline fallback as
a manual gap. It is covered by `src/tests/serviceWorker.test.ts`, which proves a failed page load returns the cached
offline page and that every other request is left to the browser.

### Update notice

Kit detects a deployment by fetching `_app/version.json` when the tab regains focus or becomes visible, on a poll every
five minutes and from the version header on data responses. The owned app serves that file from
`app/.svelte-kit/output/client/_app/version.json` inside the worker's session directory (the worker's `app` copy, not
the checkout). Swap it only for the seconds the page needs, then restore the exact original bytes, with a new value of
the same byte length (the file server keeps the old `Content-Length`):

1. Open the page and set a marker, `window.__marker = 'x'`. Schedule the check from the page,
   `setTimeout(() => window.dispatchEvent(new Event('focus')), 3000)`, in `evaluate_script`.
2. In the shell, write the new version string, sleep 6 seconds and write the original back. `updated.current` stays
   true after one detection, so later tool calls see an unchanged build.
3. Expected: one toast `A new version of TroopToTask is available.` with `Later` and `Refresh` in a polite
   `Notifications` region at the top center, the focused element unchanged, and `window.__marker` still set.
4. With the toast up, Alt+T moves focus into the region, and Tab reaches `Later` then `Refresh`.
5. A sidebar link click loads a new document: `window.__marker` is gone, `performance.timeOrigin` changed and the
   navigation entry is for the link's URL. Without a detected update, the same click keeps the marker (control).
   Clicking the active sidebar link (the current URL) also loads a new document once the update is detected; without
   one it stays in-app.
6. `Refresh` reloads (navigation entry type `reload`). Detect again, then `Later`: the toast goes and does not return.
7. Open `/personnel/verify-able/data-sheet?edit=1`, change `Duty role`, detect the update. `Refresh` raises the
   browser's leave prompt: register `addEventListener('beforeunload', e => (window.__bu = e.defaultPrevented))` and
   click it with `evaluate_script` and `dialogAction: dismiss`. Expected: `__bu` is true, the page stays, the edit is
   kept and the toast still offers `Refresh`. A sidebar link click opens `Discard changes?` with no document load and
   no beforeunload; `Discard changes` then leaves in-app.
8. At 390 and 1280 px, open `Add Person` from Personnel, detect the update and compare bounding boxes. `Cancel` and
   `Add person` never sit under the toast. At 390 the sheet's `Close` and title do sit under it until `Later`.

Restore `version.json` before `cleanup`. This verifies the client's detection with a swapped file, not a real new build,
so after `Refresh` the page runs the same build.

### What's New fixture state

The owned session writes `changelog-last-seen-USER_ID` in local storage with the id of the newest published What's New
entry before navigation. AppShell writes that same key and value when a real user closes the dialog. There is no
provider preference row for this dialog. Provider-session actors, seeded login contexts and `actor --form` use it.
Entries live in the `whats_new_entries` table, so a browser that has seen the newest entry stays quiet; publishing a
newer entry from Admin makes the dialog appear once.
The dialog lists the newest three published entries and links to the all-updates page.

Run `$V actor --show-whats-new manager home` to leave that key absent. Take a fresh snapshot and verify the What's New
dialog appears, close it through its visible control, then reload and verify it stays dismissed. Use What's new in the
account menu (sidebar name card, or `More` on a phone) to reopen it manually. Compare the saved key only in the owned synthetic browser.

## Gotchas

- When preference lifetime wiring changes, repeat the preference-triggered reload and held-save navigation checks in
  steps 1 and 2.
- Browser preferences use the first admitted shell seed for a user/Organization provider lifetime. Same-Organization
  navigation or an older revalidated seed must not replace local intent; full reload and a new admitted
  user/Organization/session lifetime read a fresh seed. Leaving a scope cancels undispatched saves; an
  already-dispatched write may persist, but its late state/feedback is ignored. Record the actual saved rows before
  returning, and distinguish cancellation from successful persistence.
- Shell controls automatically reload to install before the deferred requests start; preference controls install on the
  already-open page. `arm-hold` dispatches the real request before delaying its response; `arm-hold-fail` dispatches
  nothing. Record which boundary was exercised.
- A control destroyed by full navigation is not a released late response. Keep state/release receipts and distinguish
  native interaction, provider reads, source mapping and lower-level tests.
- Saved/deleted Group or View IDs need selection validation, but never reintroduce a deleted catalog merely to satisfy a
  preference. Record unavailable stale-choice proof explicitly until the owned fixture can exercise it.
- First-paint and deferred chrome reads, optional fallbacks, lazy parts, request-local membership reuse, canonical
  redirects, header count and switcher races, and account/Organization/session replacement are covered by AppShell
  `appShellRead.server.test.ts` and `appShellProvider.server.test.ts`, Delivery `appShellRequestDelivery.test.ts`, the
  root-layout, Organization admission, chrome JSON route, Organization membership provider, AppShell Header,
  Organization Layout and Identity session metadata tests. Inspect actual behavior; screenshots alone cannot prove
  server timing or request-local state.
