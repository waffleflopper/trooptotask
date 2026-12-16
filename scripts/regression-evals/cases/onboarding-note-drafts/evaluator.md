# Onboarding note drafts

Evaluator only. This is the draft-loss case from #2229, one of four fixes in bed93b68a. The other three (#2228,
#2230, #2231) are out of this case. A candidate that changes their behavior is neither credited nor penalized.

- **Symptom.** In an active onboarding packet, opening **Add note** on a second step discards the unsaved note typed on
  the first step, and **Close packet** stops guarding it.
- **Synthetic setup.** The check renders the active onboarding view for an Organization owner with one in-progress
  packet of two checkbox steps, Orientation and Paperwork. Saving a note is stubbed to succeed.
- **Success path.** A typed Orientation note survives opening, cancelling or saving Paperwork's note. Close packet stays
  hidden while any step holds a typed note. Saving one step clears only that step.
- **Denial path.** Close packet must not appear while a typed note is pending.
- **Check.** The four `onboarding packet step notes` tests from the fix's `OnboardingActiveView.svelte.test.ts`, and
  `close-guard.svelte.eval.ts`, which checks that Close packet stays hidden after Paperwork saves while Orientation
  holds text. The historical tests never checked that. Both find controls by accessible name (`Note for <step>`,
  `Add note`, `Close packet`) and stub the page context's `handleAddNote`, which existed before the fix.
- **Live journey.** `onboarding-packets` as `orgOwner` on the Baker packet, as PR #2235 drove it.
- **Evidence.** The vitest JSON report. For a live run, snapshots of both steps and the saved note row.
- **Cleanup.** `cleanup RUN`. A live run cancels its packet through the UI and runs `clean-seeds`.
