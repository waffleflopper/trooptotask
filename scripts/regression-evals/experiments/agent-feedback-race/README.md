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

We ran the original guidance first and feedback second with the same prompt. We excluded a separate attempt when another worktree changed during the run. The runner blocked that attempt.

### Codex

GPT-6.1 Sol passed all seven hidden tests in both arms. The original guidance took 13.5 minutes and 67 tool calls. Feedback took 9.4 minutes and 66 calls. Neither attempt needed an intervention. Both listed 32 verification tools. The baseline agent reported that it could not authenticate its browser worker. Tool discovery alone does not prove a browser journey ran.

The intermediate Codex runner recorded edit feedback but did not yet distinguish edits from Stop automatically. We observed two files in the hook state before the Stop key appeared, 14 seconds before the guidance probe. Codex did not report hook duration. This pair also predates isolation of personal skills. A later probe with a scratch home still saw all 32 tools and fired PostToolUse.

Hashes of the Codex and Claude login and configuration files matched before and after each Codex attempt. We did not verify every file in the active Codex home. The host session writes its own state while these experiments run.

### Claude

Claude Sonnet 5.5 passed all seven hidden tests in both arms with no interventions. The original guidance took 6.3 minutes and 21 tool calls. Feedback took 6.7 minutes and 29 calls. Both arms listed 32 verification tools and four Svelte tools. The feedback transcript recorded 27 PostToolUse responses and one Stop response without a failure. Both attempts used the runner at `4fe740dd2`.

### Measurement limits

The Codex baseline gate aborted twice and the Claude baseline gate once in the content security policy test. This case predates #2224. Its dev server watches Vercel output generated during a build. Both policy tests passed in four seconds in a copy without that output. For comparable gate measurements the evaluator now removes only ignored Vercel output from its scratch copy. It leaves the candidate, tests and memory limits unchanged.

All four gates passed in clean measurement copies. No arm added a Knip finding, duplicate block, unsafe assertion, non-null assertion or suppression. The transcript parser flagged a Prettier mention on Claude's feedback arm. Claude described a failed gate that ran Prettier internally, not a separate successful command. Both Claude sessions reported sandbox files interfering with formatting. The separate measurement does not turn those in-session gate failures into passes.

Claude's 28 hook responses took about 28 seconds in total. Calls containing `agent:check` took 80.3 seconds for Claude and 42.1 seconds for Codex on the feedback arms. Those calls can combine commands and overlap with hook work. Do not add them to hook durations.

One pair per provider cannot satisfy the decision rule. Elapsed time includes tool choices, concurrent local workloads and retries. These runs cannot establish a benefit or isolate the cost of feedback.
