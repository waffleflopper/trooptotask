# Evaluations permissions (blocked)

The issue named 053cb0a4a as an Evaluations permissions fix. Its PR (#2236) describes a refactor that shares one edit
interpretation between the draft, Create, Edit and Change Rater, and removes redundant roster reads. It states that
behavior is preserved.

Every test file the fix added or changed was run on the pre-fix revision with the fix's versions overlaid: 72 of 72
passed, the same as on the fix. Without a failing pre-fix control there is no regression to hand a worker, so the case
stays blocked. Replace it with an Evaluations commit that changed an observable allow or deny outcome.
