---
area: critical-tasks
covers:
  - src/routes/org/[orgId]/critical-tasks/(workspace)/library/**
  - src/routes/org/[orgId]/api/ict-tasks/**
  - src/routes/org/[orgId]/api/critical-tasks/settings/**
  - src/routes/org/[orgId]/critical-tasks/(workspace)/+layout.svelte
  - src/routes/org/[orgId]/critical-tasks/(workspace)/+layout.server.ts
  - src/routes/org/[orgId]/critical-tasks/(workspace)/+error.svelte
  - src/routes/org/[orgId]/critical-tasks/(workspace)/criticalTasksWorkspace.server.ts
  - src/routes/org/[orgId]/critical-tasks/+layout.server.ts
  - src/routes/org/[orgId]/critical-tasks/+error.svelte
  - src/features/critical-tasks/criticalTasksWorkspaceLane.ts
  - src/features/critical-tasks/criticalTasksWorkspaceRefresh.svelte.ts
  - src/features/critical-tasks/server/criticalTasksWorkspaceQuery.server.ts
  - src/features/critical-tasks/utils/criticalTasksPolicy.ts
  - src/features/critical-tasks/stores/importReplies.ts
  - src/features/critical-tasks/components/CriticalTasksMatrixSkeleton.svelte
  - src/features/critical-tasks/components/IctTaskLibraryPage.svelte
  - src/features/critical-tasks/components/CriticalTasksDefaults.svelte
  - src/features/critical-tasks/stores/ictTasks.svelte.ts
  - src/features/critical-tasks/import/ictTaskImportLane.ts
  - src/features/critical-tasks/utils/ictTaskLibrary.ts
  - src/features/critical-tasks/server/criticalTaskLibraryPersistence.server.ts
  - src/features/critical-tasks/server/inMemoryCriticalTaskLibrary.test-support.server.ts
  - src/features/critical-tasks/server/ictTask*.server.ts
  - src/features/critical-tasks/server/criticalTasksSettings*.server.ts
---

# Manage the Critical Tasks library

A member with Critical Tasks configuration access maintains the unit's task definitions. Other members may see readiness
without gaining library write access, and one Organization's tasks must not appear in another.

## Sub-features

- `task-library`: create and edit a task's code, title, description, category, MOS applicability, expiration override and
  order; save and read it again after reload.
- `task-import`: import a multi-tab workbook on its own page: map columns, review New, Update, Restore and Unchanged
  rows matched by task code, fix a value inline, skip a row, commit, download the rows not imported and read the import
  back as Unchanged.
- `import-lost-reply`: a committed import write whose provider reply is lost reports its actual saved effects and
  preserves task identity.
- `task-lifecycle`: archive and restore a task without deleting an existing completion reference; active and archived
  filters show the correct records.
- `task-settings`: an Organization-scoped Critical Tasks configurator saves the default expiration and warning window
  without changing unrelated policy values.
- `task-access`: Critical Tasks `configure`, `view` and no-access members have distinct library permissions.
  Group-scoped configuration and a foreign Organization cannot write Organization A's library.
- `task-failure`: a duplicate code or failed save leaves the existing task intact and permits a corrected retry.
- `workspace-reuse`: moving between the matrix, Task Library and a task record keeps the loaded workspace; only each
  page's own load runs. Reports sits outside the `(workspace)` route group and never loads the workspace, so returning
  from Reports to the matrix loads it again.
- `workspace-read`: the readiness matrix, individual task record and Personnel Readiness tab show active tasks and
  scoped Personnel after their streamed workspaces load, and Reports shows them from its own page load; a configure
  member also receives archived definitions on every page inside the Critical Tasks workspace, and those pages show only
  active tasks.
- `import-switch`: the Organization switcher waits while an import saves, and the saved rows land only in the
  Organization that started it.
- `screen-states`: the task list buttons, task form and Defaults errors, the import page, and loading, empty, denied,
  foreign, narrow, dark and URL states (step 9).

## How to get to it (user POV)

Sign in to Organization A and choose `Critical Tasks` in the Organization navigation (its label, tooltip and breadcrumb all read
`Critical Tasks`), then `Task Library`. Use `New Task`, the selected task's `Edit`, `Archive Task` or `Restore Task`, or
the `Import` link (on the toolbar row, or in `More ICT task library controls` when the row is narrow). Import opens its
own page at `critical-tasks/library/import`, which steps through File, Columns, Review and Done. `Import` is disabled
while the New Task or Edit form is open.
`Defaults` on the same toolbar (or in More when narrow) opens the `Critical Tasks Defaults` dialog and uses the same
configure permission.

## Helper controls

The [Critical Tasks library recipe](critical-tasks-library.md#driving-it-with-verifyapp) owns
`fault arm ict-tasks-insert-lost-ack`, `ict-tasks-update-lost-ack`, `ict-tasks-reorder-lost-ack` and
`ict-tasks-import-lost-ack`. They forward one matching `POST` or `PATCH` to exact `/rest/v1/ict_tasks` (the task form),
or one `POST` to `/rest/v1/rpc/reorder_ict_tasks` or `/rest/v1/rpc/import_ict_tasks` (an import chunk), on this
worker's loopback provider, consume a successful reply and throw `TypeError('fetch failed')`. A provider refusal passes
through unchanged. Reads, other methods, endpoints and origins remain untouched. They are table-scoped rather than row-
or Organization-scoped, so drive one intended mutation at a time and run `fault restore` before unrelated writes. Save
`fault state` with its actual `providerStatus`, native counts/errors and exact provider rows. These synthetic
post-commit transport losses establish committed-versus-reported import behavior, not an actual provider outage. Test
with `node --test scripts/verification/outbound-controls.test.mjs` before freezing controls for a run.

## Driving it with verify:app

Preconditions: set `V="node .agents/skills/verify-trooptotask/helpers/control.mjs --worker $WORKER"`, then run
`$V fixture`. It supplies Organization A's active `ictTaskAlpha` (68W, one retained completion) and `ictTaskGeneral`
(all MOS), archived `ictTaskArchived`, and Organization B's private `ictTaskForeign`. `ictConfigurator` is an ordinary
Organization A member with Critical Tasks `configure`; `ictViewer` has `view`; `ictScoped` has `configure` but
Alpha-only Group scope; `ictForeign` configures Organization B. The existing `rosterManager` has Training access and no
Critical Tasks access. Use `orgOwner` to confirm unrelated Organization policies remain available to an owner.

1. **Entry and filters:** With `$V actor ictConfigurator critical-tasks`, use the visible `Task Library` link. Expect
   only Organization A's active tasks in sort order, with the Alpha task's 68W label and All-MOS task. On the library
   page, search for `VERIFY-ICT-ALPHA`, select MOS `68W`, clear filters, then switch to `Archived` and find only the
   archived task. Reload and confirm the same A records; the foreign code must be absent. Capture the entry, filters and
   second read. `$V rows ict_tasks orgA` and `$V rows ict_tasks orgB task_code VERIFY-ICT-FOREIGN` provide separate
   synthetic provider readback.
2. **Readiness and reports:** As `ictConfigurator`, let the Critical Tasks matrix finish loading. Expect Organization
   A's active Alpha and All-MOS task codes, Alpha and Bravo Personnel, and no archived or foreign task code. Open the
   visible `Reports` link and require the readiness summary to show the same active task codes. As `ictScoped`, expect
   only Alpha Personnel in the matrix; as `ictForeign`, expect only Organization B's Person and task. As `orgOwner`,
   open Personnel, choose Able's row, open its Readiness tab, and expect the Critical tasks table to read `1 of 2 ready`
   (50%). A Personnel `manager` without Critical Tasks access must not see that readiness value on the same tab. Open
   Able's matrix row and expect the individual record to retain the Alpha completion's date, expiration and
   Demonstration method, while the All-MOS task is not recorded. Capture the loaded matrix, individual record, report
   and Personnel Readiness tab, then revisit the library to confirm Active and Archived still separate after reload.
   This journey does not replace completion-write checks.
3. **Create and edit:** Use `New Task` to enter a unique code and title, a Description marker, category,
   comma-separated MOS values, expiration and sort order, then `Create Task`. Expect the new code and normalized
   values in the selected details. Reload; find the same ID and description with `$V rows ict_tasks orgA task_code
CODE`. Edit its title, Description and expiration, save, reload, and require the same ID and new values. Cancel a
   second edit and require no change. Type in any field of `New Task` or `Edit` and click a sidebar link: the page
   stays and `Discard task changes?` asks; `Keep editing` returns to the typed form and `Discard changes` leaves for the
   clicked page. An untouched form, or one typed back to its starting values, leaves without asking. `New Task` and `Edit` move focus to `Task code`, and `Cancel` returns it to the
   button that opened the form. A duplicate code must show a save error and leave the prior row unchanged; retry with
   a new code. Do not treat a toast or enabled button alone as persistence proof. **Direct-edit lost reply.** Record
   the original task ID and title, then edit its title. Arm `$V fault arm ict-tasks-update-lost-ack` before Save
   Changes. Require the public not-confirmed message with check and reload guidance, a neutral alert heading, the
   retained title draft and no success feedback. Capture the provider PATCH receipt and same-ID readback separately.
   Restore the fault, reload to inspect the saved title, then restore the original through Edit and a normally
   acknowledged Save Changes. A duplicate-code refusal must keep its specific reason and draft. For archive reply
   loss, require uncertainty feedback with the current view and confirmation retained until reload; inspect the actual
   saved archive state and restore visibly.

   **Atomic reorder.** Record exact task IDs and original sort orders with `$V rows ict_tasks orgA`. With no filters,
   use a visible Move up or Move down button. Native network observations must show one
   `POST /org/:orgId/api/ict-tasks/order` and one provider `POST /rest/v1/rpc/reorder_ict_tasks`, with no `ict_tasks`
   PATCH. `network arm-observe|arm-hold|arm-hold-fail PAGE ict-tasks/order` selects only the exact same-origin A POST.
   Hold delays the real reply after dispatch; held failure returns one synthetic 503 before dispatch. Restore the
   control after each case. Both Move buttons stay disabled until the reply, and focus returns to the pressed control or
   the other enabled Move button in its row. Require the intended order after reload, then restore the original order
   with a normal move. Arm `$V fault arm ict-tasks-reorder-lost-ack` before another move. Capture the public
   not-confirmed message with reload guidance, no success feedback, the provider receipt with `providerStatus: 200` and
   exact row readback separately. Expect both affected rows at their moved orders and never a half-swap or equal orders
   that were not equal before. Restore the fault and reload; the page must show the complete moved order. For a stale
   move, open a second tab before a normal move, then repeat the same move there without reloading. Use observation
   only, with provider faults restored. Capture the actual order POST status and response body plus rendered feedback; a
   pending request without a response establishes neither a refusal nor its cause. Require HTTP 409, the order-changed
   message with reload guidance and no row change; the move must not toggle back. Restore the original order with a
   normal move. For a tie, give two adjacent tasks the same order through Edit, move the later one up, and require the
   swapped display after reload with only the rows needed to separate them changed. For overlapping tied moves, record
   and then set three adjacent task Sort order fields to `0` through Edit. Call their ascending task codes A, B and C in
   the evidence. Open both tabs on that same view. In the first tab move A down, then in the stale second tab move B
   down. Require first success, second HTTP 409 with reload guidance, and provider order B, A, C after reload. Repeat
   from the original tied state with B down first and stale A down second; require A, C, B. Both commands must include
   unchanged swap participants and crowded boundary chains around propagated changes. Extend each boundary through
   original adjacent Sort order gaps of zero or one, stopping at a gap of at least two. For a disjoint race, assign four
   tasks with ascending codes A through D the Sort orders A=2, B=0, C=0, D=1. Open both tabs on the B, C, D, A view.
   Move B down first, then stale D down. Require first success, stale HTTP 409 with reload guidance, and
   provider/reloaded order C, B, D, A. Also check five tasks with A=1, B=0, C=2, D=0, E=1 from the B, D, A, E, C view.
   Move D down first, then stale E down. Require first success, stale HTTP 409 and provider/reloaded order B, A, D, E,
   C. Restore recorded orders between fixtures and after both races. Guards remain at their saved order and retain
   `updated_at`; the acknowledgement contains all participants. Restore every original Sort order through Edit. The
   1,000-row command limit counts guards too; a local swap in a large gapped library remains supported, while an
   oversized propagated or guarded span sends no command and offers Edit. Lower-level planner tests own those size
   limits. For the supported-order guard, set two adjacent active tasks to Sort order `2147483647` through their
   ordinary Edit forms. Move the later task up, which would require `2147483648` to separate the tie. Require
   `This move exceeds the supported ordering limits. Use Edit and set its Sort order instead.`, zero order POSTs,
   unchanged provider rows and unchanged visible order after reload. Restore both original Sort order fields through
   Edit and verify them. Component and SQL contract tests own refused, archived, foreign and concurrent moves.

4. **Archive and references:** Select seeded `ictTaskAlpha`; the detail shows one completion record. Archive it through
   the confirmation. Before reloading, return to the matrix through the visible `Critical Tasks` link: its column is
   gone and `Record completion` no longer offers it. Expect it to leave Active and appear under Archived after reload,
   with the same task ID and `$V rows personnel_ict_completions orgA ict_task_id TASK_ID` still returning the original
   completion ID. Restore it from the reloaded library, return to the matrix through the `Critical Tasks` link, and
   require the restored column with its saved completion before any manual reload. The first navigation after a restore
   attempt reloads the workspace once. Reload and require the same active task and completion. Archive only a uniquely
   created task after its proof; the UI has no delete, so restart this owned disposable worker to remove created rows
   before another journey needs a fresh seed.
5. **Import:** Build a synthetic workbook with exceljs. Give tabs `Clinical` and `General` two banner rows above the
   header `Task #, Task Title, Category, MOS, Months valid`. `Clinical` holds `VERIFY-ICT-NEW1`
   (`Verification New Task`, Airway, 68W, 12), `verify-ict-alpha` (`Verification Alpha Critical Task (rev)`, Clinical,
   68W, 24) and `VERIFY-ICT-BADMOS` (`Verification MOS Fix Task`, Clinical, `68W, Combat medic`, 6). `General` holds
   `VERIFY-ICT-ARCHIVED` and `VERIFY-ICT-ALL` with their seeded titles, plus `VERIFY-ICT-NOTITLE` with no title. As
   `ictConfigurator`, follow `Import` and drop the file. Columns reads `2 sheets read · 6 rows` with row 3 as the
   header. `Months valid` starts at `Don't import`; set `Import Months valid as` to `Expires after (months)` and require
   `5 of 5 columns used` and `Review 6 rows`.

   Review shows `All · 6`, `Needs a fix · 2`, `New · 1`, `Update · 2` and `Unchanged · 1`. Alpha reads Update with the
   new title over the struck-through old one and `24` over `12`. ARCHIVED reads Update with `Status: Archived → Active`
   under its row (on a 390 card, as a `Status` line). BADMOS shows an editable MOS cell with
   `COMBAT MEDIC is not an MOS code. Use 2 to 6 letters or digits.` and NOTITLE an empty Title cell with
   `A new task needs a title.` `VERIFY-ICT-ALL` sits behind `1 row already matches. Nothing to save.` and `Show`.
   `Import 3 changes` stays disabled while rows wait for a fix. Type `68W` into the BADMOS MOS cell and press Enter (it
   becomes New), then skip NOTITLE: the footer reads `4 changes ready` and `2 added · 2 updated`. Import. Done reads
   `4 changes saved.` with Added 2, Updated 2, Unchanged 1 and Skipped 1, and `1 row not imported` lists NOTITLE with
   `You skipped this row.` Arm `$V export arm PAGE`, choose `Download these rows (.xlsx)` and save it with
   `$V export save`: its `General` sheet keeps the original header plus `Reason`, and its one row reads
   `You skipped this row.` `$V rows ict_tasks orgA` shows NEW1 (Airway, 68W, 12), BADMOS (`["68W"]`, 6), Alpha's new
   title with 24 months on the same ID, and ARCHIVED with `archived_at` null on the same ID.

   Choose `Import another file` and drop the same workbook with the same mapping. Review reads `Unchanged · 4` behind
   `4 rows already match. Nothing to save.`, BADMOS and NOTITLE still need a fix, and `Import 0 changes` stays disabled.
   For description/order mapping, reload the import page and upload a CSV headed `Task code,Description,Sort order`
   with a `VERIFY-ICT-NEW1` row containing a unique description and order `42`. Require Update, save, then verify the
   same ID and both values with `$V rows ict_tasks orgA task_code VERIFY-ICT-NEW1`. Reload the import page and upload a
   second CSV for that code with the same headers and blank Description and Sort order cells. Require Unchanged and
   verify the saved description and order remain. Blank cells preserve saved values rather than clearing them.
   Restart the owned worker to clean up imported rows.

   **Committed import with a lost provider reply.** As `ictConfigurator`, import a CSV with header `Task code,Title` and
   two unique codes. Read both codes with `$V rows ict_tasks orgA task_code CODE` and require zero rows before
   confirmation. Arm `$V fault arm ict-tasks-import-lost-ack` on Review, then choose `Import 2 changes`. The control
   forwards one exact owned-provider `POST /rest/v1/rpc/import_ict_tasks`, consumes its successful reply and throws a
   synthetic transport error. Expect Done to read `2 changes saved.` with Added 2, one provider row per code, and
   `providerStatus: 200` in `$V fault state`. Restore `$V fault restore` before any other mutation.

   For the adjacent update, record one imported code's ID, import it again with a changed title and arm
   `$V fault arm ict-tasks-import-lost-ack` on Review. This loses the successful import command's reply; the server
   reads back only the rows it created, so it returns an unconfirmed result for the updated row. Done reads `0 changes saved.` with `Not confirmed 1`,
   `Check the task library before importing these again.` and `The last batch was not confirmed`; the row is listed as
   the server's check-before-retrying reason. The provider row has the new title on the same ID. Restore the fault
   before other work. These controls match this worker's table and method, not a particular row or Organization; drive
   one mutation at a time.

   In a mixed batch, confirmed saves and known failures keep their own results when another row is unconfirmed. Only
   confirmed records merge into the task library. Done counts the unconfirmed rows separately, leaves confirmed rows out
   of the not-imported workbook, and marks later chunks Not attempted without sending them.

   **Lost browser batch reply.** Use `$V network arm-drop PAGE ict-tasks/batch [ORDINAL]` before Import. This dispatches
   the real exact same-origin A POST, records its status, then rejects the browser reply once. Done counts the affected
   rows as Not confirmed with the same guidance and no automatic resend. Read saved codes separately and restore the
   hook. Earlier confirmed chunks remain counted; later unsent chunks are not imported.

6. **Settings:** As `ictConfigurator` in the task library, choose `Defaults`, save distinct valid expiration/warning
   values, and reopen after reload to see them persist. The dialog closes and `Critical Tasks defaults saved` shows as
   soon as the server confirms; the library then reloads its workspace, so focus starts on the page. With an edited
   value, Escape and an outside click keep the dialog open; Cancel closes it, returns focus to `Defaults` (or to More
   when it folded) and reopens on the saved values. While `New Task` or `Edit` holds a task form, `Defaults` is
   disabled, because a defaults save reloads the workspace and would drop that draft. Restore the original values
   through the same page and read them again. Confirm the matrix reflects the saved thresholds after a fresh load. As
   `ictConfigurator`, attempt the mixed `Settings` → `Policies` page and direct Organization settings POST: both must
   remain denied. As `ictViewer` and `ictScoped`, send a valid signed-in POST to the dedicated Critical Tasks settings
   endpoint and require denial plus unchanged defaults. A `400` payload error is not permission proof.
7. **Dedicated and foreign access:** As `ictViewer`, open Critical Tasks readiness and attempt its library link and
   direct library route; expect no configure controls. Send a valid signed-in `POST /org/<orgA>/api/ict-tasks` from this
   page and require `403` or `404` plus `$V rows ict_tasks orgA task_code UNIQUE` returning zero. Repeat with
   Training-only `rosterManager` and Group-scoped `ictScoped`; Critical Tasks configuration requires the dedicated lane
   and Organization scope. As `ictForeign`, confirm its B task appears in B's library while A's code does not; an
   authenticated A task write must be denied and leave A unchanged. For `ictConfigurator`, an ordinary
   Organization-scoped member's valid create must persist; if UI or provider rejects it, preserve the exact
   request/status, unchanged row count and visible error as a baseline defect rather than changing the expectation.
8. **Workspace reuse:** As `ictConfigurator` on a settled matrix, clear resource timings and visit `Task Library`, then
   the matrix through the visible `Critical Tasks` link. The page-data probe from the skill's Drive section may show one
   `library/__data.json` whose Critical Tasks layout digits are `0`, and nothing for the return. The matrix must stay
   visible without a loading gap.

9. **Library, Defaults and import screen states.** Use the [component foundation](component-foundation.md) recipe's
   `reader.js` for focus, `aria-*` and live regions. Record each row PASS, FAIL, UNAVAILABLE or UNRUN with actor, width
   (1280x800 or 390x844) and theme; a FAIL stays FAIL until the same row passes on a later candidate. Toggle the theme
   with `Toggle theme` and the width with native `resize_page`.
   - ID: L1
     - Control or state: Task list selection buttons
     - How to reach it: `ictConfigurator` on `critical-tasks/library`, both widths
     - Expected: Each row is one `Button` named by its code and title, `aria-pressed="true"` on the selected row only.
       Tab reaches it; Enter and Space select it and keep focus; the app 3px ring shows on `:focus-visible`; the row is
       at least 24px tall. After a Move up or Move down press, focus stays on an enabled move button for that task,
       never `body`.

   - ID: L2
     - Control or state: Task form duplicate code
     - How to reach it: `New Task`, enter `VERIFY-ICT-ALPHA`, a title, category, `68W`, 12 and an order, then
       `Create Task`
     - Expected: The form stays open with every value. The error is a `Field.Error` on `Task code`: `aria-invalid="true"`
       and an `aria-describedby` that resolves to it. Focus stays in the form. `$V rows ict_tasks orgA` is unchanged. A
       raw `<p>` is a FAIL

   - ID: L3
     - Control or state: Task form required fields
     - How to reach it: `New Task`, `Create Task` with every field empty
     - Expected: Each required field shows its own associated error (`aria-invalid`, resolving `aria-describedby`), or
       `Create Task` is disabled with a stated reason

   - ID: L4
     - Control or state: Defaults labels and range
     - How to reach it: `Defaults` on the toolbar: read both inputs, then type `0` into Default expiration
     - Expected: `Default expiration` and `Expiring-soon window` resolve as labels and their help text resolves through
       `aria-describedby`. The range message is associated with the invalid field (`aria-invalid="true"`). Save is
       disabled with that reason

   - ID: L5
     - Control or state: Defaults failed save
     - How to reach it: As `orgOwner` in Members, change `ictConfigurator` to Critical Tasks view while its library page
       is open, then open `Defaults`, change a default and Save
     - Expected: The server's permission refusal renders as an `Alert` (`role="alert"`) inside the open dialog with
       `Your entered defaults are kept. Try Save again.`, the entered values stay, focus returns to Save, and
       `$V rows organizations orgA` is unchanged. Restore the exact membership afterward

   - ID: L6
     - Control or state: Task import page
     - How to reach it: `Import` on the library toolbar (or in More at 390), then the step 5 workbook through Review;
       Tab from `Search`
     - Expected: The link opens `critical-tasks/library/import` with `Import tasks` and the File, Columns, Review and
       Done steps. Tab reaches each editable fix cell and then its row's Skip button in row order; each fix cell is
       `aria-invalid="true"` with an `aria-describedby` that resolves to its message, and the app's 3px ring shows on
       `:focus-visible`

   - ID: L7
     - Control or state: Loading
     - How to reach it: `server-source arm ict_tasks hold 1 120000` on Dashboard, then choose `Critical Tasks` and `Task Library`
     - Expected: A labelled loading region (`role="status"`, `aria-live="polite"`, no `aria-busy` on the live region)
       shows while the workspace is pending, not a blank page. `New Task`, `Import` and `Defaults` stay disabled with
       `Critical Tasks are still loading.` until release. A full load of `critical-tasks/library/import` under the same
       hold keeps its title and steps and shows the `Loading import` skeleton; after `server-source restore` it reaches
       File. Under `server-source arm ict_tasks fail-hard 1` the import page shows `Unable to load Critical Tasks` with
       `Retry Critical Tasks`, which reaches File after restore. Release with `server-source restore`

   - ID: L8
     - Control or state: Empty search and archived filter
     - How to reach it: Search `NO-SUCH-TASK`; switch to `Archived`
     - Expected: An `Empty` state names the empty filter result; the archived list shows only `VERIFY-ICT-ARCHIVED`

   - ID: L9
     - Control or state: Denied and foreign
     - How to reach it: `ictViewer` and `rosterManager` open `/org/<orgA>/critical-tasks/library` directly; `ictForeign`
       opens the same A address
     - Expected: The viewer and Training-only member get a settled denial (403 page or `Access Restricted`), with no
       library controls, including `Defaults`. The foreign member gets a 404 `Page not found` with no A data.
       `ictOperator` (completion operate, no configure) gets the 403 page at `critical-tasks/library/import`, and a
       valid signed-in `POST api/ict-tasks/batch` returns 403 with no new row

   - ID: L10
     - Control or state: Narrow and dark
     - How to reach it: 390x844 dark: list, selected task details, the edit form, the Defaults dialog from More
     - Expected: No horizontal document overflow (`scrollWidth` equals `clientWidth`); controls stack inside the 358
       column; text and borders are visible in dark

   - ID: L11
     - Control or state: URL and selection state
     - How to reach it: Select a task, search, choose MOS `68W` and `Archived`, then reload
     - Expected: The address and storage carry no selection, search, MOS or status filter. After reload the library
       shows the Active list with an empty search and no MOS filter, and the first listed task is selected

10. **Import across a switch.** As `$V actor ictSwitch critical-tasks/library`, follow `Import`, drop a CSV with header
    `Task code,Title` and one unique code, and open Review. Arm `$V network arm-hold $PAGE ict-tasks/batch` and choose
    `Import 1 change`: the footer reads `Saving 0 of 1 change`. Choose Organization B in the switcher: the page stays on
    A's import and shows `Your import is still saving. You can leave when it finishes.` Release the hold. Done reads
    `1 change saved.`, `$V rows ict_tasks orgA task_code CODE` returns one row and orgB none. Imports over 500 rows send
    later chunks only after the first returns in the same Organization; the import-flow commit tests own that ordering.

For direct denial proof, use the signed-in page's `evaluate_script` only for authenticated `fetch` with a valid unique
task payload, then compare exact provider rows using `$V rows`.

## Gotchas

- The Critical Tasks workspace requires read access; the library route load and page require configure access. Archived
  definitions are decided when the workspace loads, so a member newly granted configure sees them after a reload. A
  hidden button establishes only the UI affordance; request status plus unchanged rows establish denial.
- Library configuration is Organization-scoped. Group-scoped access may still read limited readiness, but it does not
  grant an Organization catalog write.
- Task archive hides a definition from active workflows and keeps its ID and completion history. Do not delete seeded
  completion rows to make an archive check pass.
- Organization policies remain guarded by owner/admin authority; Critical Tasks defaults use the dedicated library
  dialog and endpoint.
- The UI provides archive and restore but no task deletion. Restart the owned disposable worker to discard uniquely
  created proof rows; `clean-seeds` cannot remove UI-created tasks.
