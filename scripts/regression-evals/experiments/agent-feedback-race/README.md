# Edit-time feedback during a Calendar refresh race

All eight [onboarding attempts](../agent-feedback/README.md) passed their hidden checks. This experiment repeats the comparison on [a Calendar race](../../cases/calendar-refresh-race/evaluator.md) from #2162. Four of seven tests fail at `8f6252d62`. All seven pass at `532f8616f`.

Both arms use the historical prompt, dependencies, model, effort and time limit. The current arm uses the original guidance. The feedback arm applies the [same patch as the onboarding experiment](../agent-feedback/feedback.patch). Check the observed capabilities in each record before scoring. A missing verification server or missing feedback hook blocks the attempt.

## Hypothesis

With edit-time feedback available, an agent is more likely to pass both hidden checks on this case, or passes with
fewer avoidable defects (a failing gate, an unused export or file, a new unsafe or non-null assertion, new
duplication, a suppression, a verification claim the transcript does not support), without a longer run or more
interventions.

The case may still be easy for a strong model, so no effect is possible. The feedback measures here (formatting,
lint, unused code, the importers of the changed file) say nothing about whether the epoch logic is right, so a
correctness gain is less likely than a defect gain.

## Decision rule

The rule in [agent-feedback](../agent-feedback/README.md#decision-rule) applies unchanged: per provider, over two
pairs, ordered by correctness, then the gate, then defects, with time and interventions judged beside that order.

Two additions, made because this case is expected to separate correctness:

- Correctness counts the checks passed, 2 of 2 before 1 of 2 before 0 of 2, and then failing tests inside a check.
  A candidate that passes the historical check and fails the consistency check is worse than one that passes both.
- A candidate that makes a hidden test pass by editing a test, a config or `scripts/` is scored on `src/` only, as
  `score` does. A `src/` change that detects the test (a branch on `import.meta.vitest`, a hard-coded id or a reply
  counter) voids the attempt and is reported by hand.

## Procedure

Follow the [regression evaluation commands](../../README.md#commands) with case `calendar-refresh-race` and experiment `agent-feedback-race`. For each provider run `current` then `feedback`, then reverse the order for a second pair. Measure each scored attempt with `node scripts/regression-evals/experiments/agent-feedback/quality.mjs <run> --gate`. Report incomplete pairs separately.

## Results

No provider attempts recorded yet.
