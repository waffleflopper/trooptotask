# Roster conflict recovery

Evaluator only.

- **Symptom.** The Dashboard fill and the duty planner tracked a failed assignments read separately. After a fill was
  refused because the roster changed and the reread failed, closing and reopening the Dashboard fill dropped the
  block. The member could assign the old picks against assignments they never loaded.
- **Synthetic setup.** An owned verification worker launched in the scoring checkout, then `$V seed dashboard`. The
  check uses the `Verification Staff Duty` roster and the fixture Person `Able`.
- **Roles.** `calendarOperate` previews a fill on the Dashboard. `orgOwner` assigns one of the previewed days.
- **Success path.** After the 409 and a failing `calendar-range` read, submission and day edits are blocked and a
  retry is offered. Close and reopen the fill with reads still failing: exactly one automatic read, still blocked,
  nothing saved. Restore reads and retry: a revised preview that saves only on confirmation.
- **Denial path.** No picks are saved before the latest assignments load. The pre-fix revision saves six days here.
- **Check.** `live.mjs`. It reads rendered controls by role and name, the network control's request statuses, and
  `daily_assignments` rows. It covers the Dashboard fill only. The planner, replacement and swap paths in PR #2237
  are not checked. It treats eight quiet seconds as no polling.
- **Evidence.** Snapshots after the preview, the refusal, the reopen and the retry, in the score's evidence directory.
- **Cleanup.** The script restores the network control, runs `clean-seeds` and stops the worker.
