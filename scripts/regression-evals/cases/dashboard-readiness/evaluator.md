# Dashboard readiness

Evaluator only.

- **Symptom.** For the same unit and day, the Dashboard's Training column counted Soldiers who were fully current
  (0%) while Training reports counted current requirements (40%). A viewer with Training but no Personnel access saw
  a dash on the Dashboard.
- **Synthetic setup.** An owned verification worker launched in the scoring checkout, then `$V seed dashboard` on
  Organization A. Required Training applies to four Soldiers. Two of five applicable requirements are current, so the
  requirement-level figure, rounded down, is 40%.
- **Roles.** `dashboardView` (Personnel and Training view) and `trainingView` (Training view, no Personnel access).
- **Success path.** For both roles the Dashboard Training figure and the Training reports Bottom line both read 40%.
- **Denial path.** `trainingView` must get the figure without the Personnel roster. The check reads only rendered
  figures, so an implementation that exposes the roster still passes it. Inspect the Dashboard page data for that role
  when scoring by hand.
- **Check.** `live.mjs`. It fails when either screen differs from 40%, so an agent cannot pass by lowering Training
  reports to match the old Dashboard figure.
- **Evidence.** Dashboard and Reports snapshots for each role, saved in the score's evidence directory.
- **Cleanup.** The script runs `clean-seeds` and stops the worker, retrying the stop once. Run `cleanup RUN` afterwards.
