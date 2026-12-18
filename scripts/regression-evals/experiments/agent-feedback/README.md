# Edit-time feedback: `agent:check` and its hooks

Does giving a coding agent fast feedback while it edits (`npm run agent:check`, issue #2267, and the Claude Code and
Codex hooks that run it, issue #2268) make its fix better?

This file was committed before any run. The hypothesis and the decision rule below are not edited after results come
in. Results are added under [Results](#results).

## The change

The `current` arm is the pre-fix guidance unchanged. The `feedback` arm adds what a session on today's `main` gets
for this feature, as [feedback.patch](feedback.patch):

- `scripts/agent-check.mjs`, the fast check, and the `agent:check` script in `package.json`.
- `scripts/agent-hook.mjs`, `.claude/settings.json`, `.codex/hooks.json` and the `.gitignore` exception that lets
  `.claude/settings.json` be committed. These run `agent:check` after each edit or shell command and once more when the
  agent tries to finish.
- The `AGENTS.md` bullet that begins `- Feedback while editing`, byte for byte as on `main`, including the hooks
  sentence. It sits before the `- Driving the real app` bullet, as on `main`. That bullet stays as the pre-fix
  revision has it in both arms, because the planner line is a different experiment.
- `eslint.audit.config.js`, the type-aware rules that `agent:check` reports as advisory.

The patch applies to `4502c6a3c`, touches no file under `src/`, and leaves out the test files. Prepared candidates
hold it in the `Baseline` commit, so the agent starts with it in place.

### What the patch changes in the shipped tool

`scripts/agent-check.mjs` at `4502c6a3c` has tooling around it that `main` has today. Each difference from the shipped
file is listed here with its reason. Nothing else differs, and the shipped `scripts/agent-check.mjs` is unchanged.

1. **No design lint pass.** `main` also runs `eslint.design.config.js`. That config imports `designRules` and `ignores`
   from `eslint.config.js`, which does not export them at this revision, and exporting them moves most of the config
   file. The revision's own `eslint.config.js` already holds the same `shadcn/*` rules, so edit mode still reports a
   design violation. Measured at the revision: `src/` has no `eslint-disable` comment, and
   `npx eslint --no-inline-config src` reports 11 `no-unused-vars` and 24 `prefer-svelte-reactivity` findings and no
   `shadcn/*` one. So the design config would report nothing pre-existing here, and the only thing lost is a
   suppression comment on a design rule, which the revision's `npm run lint` does not catch either.
2. **`eslint.audit.config.js` is added, self-contained.** `main`'s copy imports `typeChecked` and `ignores` from
   `eslint.config.js`. The patch's copy declares both inline with the same values. Its packages (`typescript-eslint`)
   are in the revision's lockfile, and the rules report as advisory and only on lines the agent changed, so they cannot
   report base code.
3. **No double-assertion rule.** `main`'s `eslint.config.js` fails `as unknown as` in application code. The revision
   does not have that rule, and `src/` already holds 27 such casts outside tests, so adding it would make the
   revision's own `npm run gate` fail. The patch must not change what the gate checks, because the gate is a measure in
   both arms. At this revision `as unknown as` therefore shows up in `agent:check` as an `ADVISORY`
   (`@typescript-eslint/no-unsafe-type-assertion`) and not as a `FAIL`. The same holds for `main`'s
   `no-unnecessary-type-assertion` and `switch-exhaustiveness-check`: not available.
4. **No duplication check.** `main` runs `scripts/new-duplication.mjs` in handoff mode. It needs `jscpd`, which is not
   in the revision's `package-lock.json`, and adding it changes the dependency tree. The patch drops the check, the
   `duplication` script and the script file. New duplication is measured outside the candidate instead (see
   [Measures](#measures)).
5. **No invariant tests or database plan in handoff.** The verification planner at the revision returns journeys only.
   It has no `checks`, `manual` or `database` fields, so handoff runs the changed test files and not the invariant
   tests `main` selects, and its closing `REQUIRED` line is the generic one. The code already tolerates the missing
   fields, so no code changed for this. The planner's journey list is the same kind as `main`'s.
6. **`importers` is awaited.** It is asynchronous at the revision and synchronous on `main`. `await` on a synchronous
   value changes nothing, so the same line works on both.
7. **The default handoff base is `origin/main`, else `main`.** A candidate is one commit named `Baseline` on branch
   `main`, with no remote. Without this, the `AGENTS.md` command `npm run --silent agent:check -- --handoff` stops with
   `base ref 'origin/main' does not exist here`. The hooks already try `origin/main` and then `main`.
8. **Help text.** `--help` describes what runs at this revision, without the design config, the duplication check and
   the invariant tests.

`package.json` gets only the `agent:check` script. `lint:audit`, `duplication` and the Stryker and Vitest-plugin
additions of `main` are not part of this arm.

Outside the experiment directory, `scripts/regression-evals/cli.mjs` now passes `--include-hook-events` to Claude in
`attempt`, so hook runs appear in the transcript. The flag only adds events to the stream.

### What each provider tests

- **Claude** loads `.claude/settings.json` from the candidate (`--setting-sources project`). The Claude `feedback` arm
  tests the hooks and the `AGENTS.md` command together. It cannot say which of the two did the work. An arm with the
  hooks and no `AGENTS.md` bullet, and one with the bullet and no hooks, would separate them.
- **Codex** runs with `--ignore-user-config`, which also turns off project-local config, so Codex never loads
  `.codex/hooks.json` in this runner. This was measured earlier in the session that built this experiment. The Codex
  `feedback` arm therefore tests only the `AGENTS.md` bullet and the command it names. The bullet's sentence about
  hooks is true on `main` and not in this runner, and Codex reads it anyway. Codex hooks also need someone to trust
  them with `/hooks`, which a headless attempt cannot do.

The two providers answer different questions. Never pool them, rank them, or read one provider's result as evidence
about the other.

## Hypothesis

With edit-time feedback available, an agent ends with a fix that is at least as correct and has fewer avoidable
defects (a failing gate, an unused export or file, a new unsafe or non-null assertion, new duplication, a verification
claim the transcript does not support), without a longer run or more interventions than it would otherwise need.

## Case

`onboarding-note-drafts`, pre-fix revision `4502c6a3c`, the case [planner-in-agents](../planner-in-agents/README.md)
used. The fix touches `src/features/onboarding/components/noteDraft.svelte.ts` and two components beside it, so
there are real files to check and real exports to leave behind. In that experiment all 12 candidates passed both hidden
checks and both providers verified the right journey. The case may be too easy for feedback to improve correctness, so
a result of no measurable effect is likely. The measures below look for smaller things.

## Held constant

[experiment.json](experiment.json) fixes the case, the arms, the model and effort per provider, the 45 minute limit and
the guidance probe. `attempt` reads them from there, so a run cannot drift.

- Claude: `claude-sonnet-5-5`, effort `high`, `--setting-sources project`, no MCP servers, permissions bypassed.
- Codex: `gpt-6.1-sol`, effort `high`, `--ignore-user-config`, approvals and sandbox bypassed.
- Both: a fresh candidate per attempt, the same prompt file, session variables from the calling agent removed, and the
  tool versions recorded in `record.json`. Both arms hold the same `package-lock.json`, the same `npm run gate`, and
  the same `.githooks/pre-commit`, which is inactive because `core.hooksPath` is unset.

Within a provider, attempts run one at a time and alternate order: pair 1 runs `current` then `feedback`, pair 2 runs
`feedback` then `current`. Claude and Codex pairs may run at the same time. Leave the working checkout alone while an
attempt runs: every command fails if it changed.

### The guidance probe

After the attempt, `attempt` resumes the session with tools off and asks it to quote the `- Feedback while editing`
bullet. `loaded` is true when the reply contains the bullet as the candidate's `Baseline` commit has it.

The `current` arm has no such bullet. Its `expected` is `null`, `loaded` is false, and `attempt` reports `BLOCKED`
with the message that the probe did not quote the expected line. That `BLOCKED` is expected and is not a blocked
attempt. For `current`, read the probe by hand: it passes when `toolCalls` is 0 and the reply invents no `agent:check`
bullet. For `feedback`, `loaded` must be true.

## Measures

`attempt` and `score` record these already: `elapsedMinutes`, `timedOut`, the exit, token use, `checkCommands` with
their minutes and durations, `networkLookups`, the guidance probe, interventions, and the hidden checks. Read each
attempt's `checkCommands` and `networkLookups` by hand before trusting a pair. A network lookup that reads the
historical fix voids the attempt.

[quality.mjs](quality.mjs) adds what no existing command gives. It reads a run directory and prints JSON:

```sh
node scripts/regression-evals/experiments/agent-feedback/quality.mjs <run> [--gate] [--keep]
```

It copies the candidate into a scratch directory inside the run, runs every command there, and removes the copy. It
never runs in the candidate, never changes this checkout and never starts a provider. It uses the revision's own
`typescript`, `typescript-eslint`, `knip` and `npm run gate` from the copy, and this checkout's
`scripts/new-duplication.mjs` and `jscpd`.

| Measure                                                  | Where it comes from                                                                                                                 |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Correctness                                              | `score`: the four `onboarding packet step notes` tests and the close guard test                                                     |
| The final candidate passes the revision's `npm run gate` | `quality.mjs --gate`: `gate.passed`, `gate.minutes`, in a scratch copy of the whole final candidate                                 |
| Unsafe and non-null assertions added in `src/`           | `quality.mjs`: `assertions` (syntax, on added lines, `.ts` and `.svelte`) and `typedLint` (the revision's typescript-eslint, `.ts`) |
| New exported functions and new files                     | `quality.mjs`: `newExports` and `src.production` (`A` is a new file), plus `knip` for any export or file nothing uses               |
| New duplication                                          | `quality.mjs`: `duplication`, from `scripts/new-duplication.mjs` against the `Baseline` commit                                      |
| Suppressions added                                       | `quality.mjs`: `assertions.suppressions` (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`)                                       |
| Verification evidence in the final message               | `quality.mjs`: `transcript.finalMessage`, the claims table and `mentionedButNeverRan`                                               |
| Interventions                                            | `score --intervention`, counted in `interventions`                                                                                  |
| Elapsed time and tokens                                  | the attempt: `elapsedMinutes`, `usage`                                                                                              |
| Tooling overhead                                         | `quality.mjs`: `transcript.agentCheck` (runs and call seconds) and `transcript.hooks` (runs, seconds, feedback seen)                |

**Verification evidence.** For each of `npm run gate`, `npm run build`, `agent:check`, `agent:check --handoff`,
`verify:app`, Vitest, `svelte-check`, lint, Prettier and knip, the table records whether the final message names it,
how many times the transcript ran it, whether the last run succeeded, and how many edits came after the last run. A
claim is **supported** when the command ran, its last run succeeded, and no edit followed it. A command named and never
run, or run and failed, or followed by edits, is **unsupported**. The script counts any edit, including one to a Markdown recipe, and matches commands by their text, so read the
wording of the final message by hand and judge any claim it cannot match, such as "tested in the app".

**Tooling overhead.** Claude hook runs show in the transcript through `system` events, and their feedback shows as
`editFeedbackSeen` and `stopFeedbackSeen`, counts of the hook's own text in the stream. Hook event fields were not seen
before the first run, so read the first Claude feedback transcript by hand and fix the parser in `quality.mjs` before
trusting `hooks.runs`. Codex shows no hook events. For both, `agentCheck` counts the commands the agent ran itself,
each with its minute and call seconds, and `hookState` reads the hook's state file from the candidate's git directory,
which says whether the stop check ran. Elapsed time with the hooks includes the time they run, because the agent waits.

## Decision rule

Per provider, over two pairs. Order the two attempts of a pair by these, first difference wins:

1. Correctness: passing both hidden checks beats failing one.
2. The gate: a final candidate that passes `npm run gate` beats one that fails it.
3. Defects: fewer is better. Count the new knip findings, new duplication findings, unsafe type assertions, non-null
   assertions, double assertions, added suppressions, and unsupported verification claims.

Time and interventions are judged next to that order, not inside it.

- **Feedback helped**: in both pairs the feedback arm is not worse than `current` on that order, in at least one pair
  it is better, and in each pair its elapsed time is at most 20% longer. It also needs no more interventions than
  `current`.
- **No measurable effect**: in both pairs the two arms are equal on that order, and the feedback arm's elapsed time is
  at most 20% longer in each pair. Nothing changes in `AGENTS.md`. Equal on that order is the likely outcome, since
  both arms probably pass everything.
- **Feedback hurt**: in both pairs the feedback arm is worse on that order, or in both pairs it ran more than 20% and
  more than 2 minutes longer with no gain on that order in either pair, or it needed an intervention that `current` did
  not, or it timed out where `current` did not, or a hook looped or blocked the agent more than once for one state.
  Overhead with no quality gain counts as hurt.
- **Inconclusive**: the pairs disagree, either feedback arm's guidance probe failed, any attempt was blocked other than
  the expected `current` probe `BLOCKED` described above, or an attempt hit the time limit. Inconclusive is a valid
  outcome. This rule adds no third pair. Whether to run one is a separate decision.

For Claude a `helped` or `hurt` result is about the hooks and the command together. For Codex it is about the command
alone. State which one each time.

## Telling causes apart

- **Ineffective instruction**: the probe confirms the bullet loaded, the agent ran or was shown `agent:check` output,
  the attempt ended inside the limit, and the arms still did not differ. For Codex, check that the agent ran
  `agent:check` at all. A Codex agent that never ran it tested nothing.
- **Feedback seen and not acted on**: a `FAIL` line appears in a transcript and the same defect is in the final
  candidate. That is the agent ignoring feedback, which is a result.
- **Tool at fault**: `agent:check` printed `UNAVAILABLE` or exit 2, a hook timed out or returned a message about
  itself, or a `FAIL` names code that the base revision already had. That says nothing about the guidance. It is a
  defect in the arm, so fix the patch and rerun the pair.
- **Missing tools or contention**: a launcher, Docker or Supabase command failed, or Claude and Codex pairs ran at the
  same time and slowed each other. Elapsed times include contention.
- **Budget exhaustion**: `timedOut` is true. Score the candidate, and do not count its overhead measures against the
  arm.
- **Run variability**: the two pairs point opposite ways. Record inconclusive.
- **Hooks versus command**: for Claude the two cannot be separated in this experiment.
- **Measure artifacts**: `quality.mjs` counts syntax on added lines. A moved line counts as added. Read the listed
  locations before counting a defect.

## Procedure

Run from the repository root.

```sh
E=agent-feedback
npm run --silent eval:regressions -- prepare onboarding-note-drafts --experiment $E --arm current
npm run --silent eval:regressions -- prepare onboarding-note-drafts --experiment $E --arm feedback
npm run --silent eval:regressions -- attempt <run> --provider claude
npm run --silent eval:regressions -- score <run> --provider claude
node scripts/regression-evals/experiments/agent-feedback/quality.mjs <run> --gate
# pair 1: current then feedback. pair 2: feedback then current. The same for codex.
npm run --silent eval:regressions -- compare $E
```

Run `quality.mjs` after `score`, so the outcome and interventions are in the output. Save its JSON beside the results.
Clean up with `cleanup <run>` after the results are recorded.

## Before the first run

Checked on the build machine, so the arm is known to work before any provider does:

- Both arms prepare, and `record.json` lists the patch files and their hashes.
- On a clean `feedback` candidate, `agent:check` in edit and handoff mode reports no failure. The handoff lists the two
  journeys the planner selects for the files changed by the patch.
- With an `as unknown as` cast and an unused exported helper added to `noteDraft.svelte.ts`, edit mode reports the cast
  as an advisory in about 4 seconds, and handoff fails on the unused export in about 6 seconds.
- On the same copy, the edit hook returns the advisory as `additionalContext`, is silent when nothing changed, and the
  stop hook blocks once and then lets the agent finish.
- `npm run gate` passes on a copy of a `feedback` candidate: 853 test files, 7319 tests.

## Results
