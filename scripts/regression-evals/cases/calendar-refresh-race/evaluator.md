# Calendar refresh race

Evaluator only. This is the same-scope refresh race from #2162, fixed by 532f8616f (shipped in #2215). The streamed
Events, the chunked availability reads and the other changes in #2215 are out of this case. The pre-fix revision is
8f6252d62, the commit that precedes the fix.

- **Symptom.** The range coordinator advanced its epoch only when a refreshed bootstrap was ready. A read sent before
  the refresh could answer while the refresh was partway applied and overwrite the rows it had applied.
- **Synthetic setup.** Both checks mount the real `LaneWorkspace`, `CalendarRangeCoordinator` and Calendar stores in
  happy-dom. Each read is held until the test answers it. A refresh is a second workspace whose assignment and special
  day rows land one at a time.
- **Success path.** An answer to a read or reread sent before the refresh began never changes the Assignments or the
  Availability rows the refresh applied, whether it lands before or after the refresh finishes. A reread asked before
  the refresh still resolves `read`, from an answer to a read made after the refresh began.
- **Denial path.** A read first sent while the refresh is partway applied is not dropped. An answer from the
  Organization the user left, including one sent before a refresh there, never reaches the new Organization's stores.
- **Checks.**
  - `replies-sent-before-refresh-are-dropped`: the three historical tests under `while a same-scope refresh is
partway applied`. Two fail before the fix. The third, a read sent after the refresh, passes before and after.
  - `refresh-snapshot-stays-consistent`: `refresh-race.svelte.eval.ts`, four tests the historical file left out.
    Availability stays on the refreshed snapshot with Assignments. A pending reread settles on the post-refresh
    answer. A read first sent mid-refresh is applied. A late Organization-left answer is dropped. The first two fail
    before the fix. The last two pass before and after, so a fix that drops everything until the refresh is ready
    fails the third.
  - Both tests find rows through `dailyAssignmentsStore` and `availabilityStore`, and drive the coordinator through
    `reread` and `need`, which exist before the fix. A correct fix with another internal shape passes.
- **Live journey.** None. The race needs two network replies in a chosen order, which the real app cannot be made to
  produce on demand. The planner replay selects `calendar-navigation`.
- **Evidence.** The Vitest JSON report.
- **Cleanup.** `cleanup RUN`.
