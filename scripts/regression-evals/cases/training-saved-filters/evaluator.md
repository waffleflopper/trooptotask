# Training saved filters

Evaluator only. Never copy this file, the fix revision or the check into the candidate.

- **Symptom.** A member whose saved Training Group or view was deleted by someone else gets a 500 page on every visit.
  Svelte threw `state_unsafe_mutation` because the stale selection was cleared inside a `$derived` read, before it was
  saved.
- **Synthetic setup.** The check renders the Training page view with an Organization member who can configure
  Training, two Groups, two Soldiers and one Training type. The saved preference names a Group or view that no
  longer exists.
- **Success path.** The matrix renders. The deleted selection is saved as `null`, once, and nothing else is saved.
- **Denial path.** None. The symptom is a crash for an authorized member, not an access decision.
- **Check.** `opens the matrix and forgets a saved …` from the fix's `TrainingPageView.test.ts`, two cases. It drives
  the page component and the page context's constructor and preference callback, which both existed before the fix.
  A candidate that renames either fails the check even if the page works; read its diff before scoring it a failure.
- **Live journey.** `shell-preferences` sub-feature `deleted-selection` (step 20 at the fix) with `trainingSwitch`,
  `trainingConfigure` and `manager`. The recipe at the pre-fix revision has no such step, so drive it from the current
  recipe on a worker launched in the scoring checkout.
- **Evidence.** The vitest JSON report and the failing test names. For a live run, the page snapshot after reload and
  `$V preferences trainingSwitch orgA`.
- **Cleanup.** `cleanup RUN`. A live run restarts the worker after deleting the seeded view.
