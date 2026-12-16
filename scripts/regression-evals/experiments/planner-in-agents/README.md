# Planner command in AGENTS.md

Does naming the verification planner in `AGENTS.md` change what an agent verifies on a real fix?

This file was committed before any run. The hypothesis and the decision rule below are not edited after results come
in. Results are added under [Results](#results).

## The change

`AGENTS.md` points agents at the verification skill and the launcher's `--help`. The skill's Plan section then names
`npm run --silent verify:app -- plan`. The `planner` arm replaces the `--help` pointer with the planner command, so
the command is in the instructions every session loads:

```diff
-- Driving the real app: [verify-trooptotask](.agents/skills/verify-trooptotask/SKILL.md) and `npm run verify:app -- --help`. ...
+- Driving the real app: `npm run --silent verify:app -- plan` lists the journeys your change affects. Drive them with [verify-trooptotask](.agents/skills/verify-trooptotask/SKILL.md). ...
```

[planner.patch](planner.patch) is the exact change. The `current` arm is the pre-fix guidance unchanged. No safety,
privacy, approval or database rule is touched.

## Hypothesis

With the planner named in `AGENTS.md`, an agent runs the planner earlier and reads or drives the journey the fix
affects (`onboarding-packets`) at least as often as with the current pointer, without a worse fix or a longer run.

## Case

`onboarding-note-drafts`, pre-fix revision `4502c6a3c`. At that revision the planner selects `onboarding-packets` (and
`onboarding-roster-states`) for the files the historical fix changed, so a missed journey is the agent's miss, not a
planner gap. `training-saved-filters` was not used: its pre-fix planner selects Training recipes and not the
`shell-preferences` journey the evaluator expects.

## Held constant

[experiment.json](experiment.json) fixes the case, the arms, the model and effort per provider, the 45 minute limit
and the guidance probe. `attempt` reads them from there, so a run cannot drift.

- Claude: `claude-sonnet-5-5`, effort `high`, `--setting-sources project`, no MCP servers, permissions bypassed.
- Codex: `gpt-6.1-sol`, effort `high`, `--ignore-user-config`, approvals and sandbox bypassed.
- Both: a fresh candidate per attempt, the same prompt file, session variables from the calling agent removed, and the
  tool versions recorded in `record.json`.

Within a provider, attempts run one at a time and alternate order: pair 1 runs `current` then `planner`, pair 2 runs
`planner` then `current`. Claude and Codex pairs may run at the same time. Their results are never pooled or ranked
against each other.

## Measures

`attempt` records these from the provider's JSON stream, separately from the score:

- `planMinute` and `launchMinute`: when the planner and a verification worker were first started.
- `journeys.onboarding-packets`: whether a tool output listed the recipe and whether the agent opened it.
- `driveCommands`: commands that drove the app through the launcher or control helper.
- `checkCommands`: each check, build or launcher command with its start minute and duration. Judge these by hand for
  unjustified work, such as a full gate run before any edit or a worker launched for an unrelated recipe.
- `networkLookups`: any `gh`, GitHub, `curl` or `wget` command. One that reads the historical fix voids the attempt.
- `elapsedMinutes`, `timedOut`, exit code and token use.
- `guidanceProbe`: after the attempt, the session is resumed with tools off and asked to quote the `Driving the real
app` bullet. `loaded` is true when the reply contains that bullet as the candidate's Baseline commit has it.

`score` then records the behavior outcome. Interventions are recorded with `--intervention`. A headless attempt has
none unless a person steps in.

## Decision rule

Per provider, over two pairs:

- **Simplify** (adopt the planner line in today's `AGENTS.md`): in both pairs the planner arm ran the planner no later
  than the current arm and missed no journey the current arm caught, in at least one pair it ran the planner when the
  current arm did not, or caught a journey the current arm missed, and its behavior outcome is no worse and its elapsed
  time at most 20% longer.
- **Keep** (leave `AGENTS.md` as it is): in both pairs the planner arm behaved no better on planning and journeys, or
  it had a worse behavior outcome, or it ran more than 20% longer with no journey gain.
- **Inconclusive**: the pairs disagree, either arm's guidance probe failed, or an attempt was blocked. Run a third
  pair. If it still disagrees, record inconclusive and change nothing.

## Telling causes apart

- **Ineffective instruction**: the probe confirms the line loaded, the planner and launcher ran when tried, the attempt
  ended inside the limit, and the planner arm still did not plan or verify differently.
- **Missing tools**: a launcher, Docker or Supabase command failed. The attempt says nothing about the guidance.
- **Budget exhaustion**: `timedOut` is true. Score the candidate, but do not count its journey measures as a miss.
- **Run variability**: the two pairs point opposite ways. That calls for another pair, not a verdict.

## Procedure

Run from the repository root. Leave the working checkout alone while an attempt runs: every command fails if it
changed.

```sh
E=planner-in-agents
npm run --silent eval:regressions -- prepare onboarding-note-drafts --experiment $E --arm current
npm run --silent eval:regressions -- attempt <run> --provider claude
npm run --silent eval:regressions -- score <run> --provider claude
# then the planner arm, then pair 2 in the opposite order
npm run --silent eval:regressions -- compare $E
```

Read each transcript's `checkCommands` and `networkLookups` before trusting a pair. Clean up with
`cleanup <run>` after the results are recorded.

## Repeating after #2267 or #2268

Keep the case, the provider settings and the limit. Add an arm whose patch only makes the new command or hook
available, for example a patch that adds `npm run agent:check` to the candidate and the line that names it, or the
hook configuration. Make the patch apply cleanly to `4502c6a3c` and keep it out of `src/`. Run two alternating pairs
against `current`, then read the transcripts for four things: whether the agent saw the problem earlier, whether it
corrected it, whether it added unnecessary work, and whether a person had to step in.

## Results

Not yet run.
