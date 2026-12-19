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

> From #2290, runs differ from the two lines above. Codex loads the candidate's hooks and MCP servers from a trusted scratch home, Claude receives the candidate's MCP servers in a scratch config, both providers keep their sandbox and approval protections, and `attempt` blocks a run whose required hooks or servers did not load. Results recorded earlier used the settings above. See the runner's [README](../../README.md#guidance-experiments).

- Both: a fresh candidate per attempt, the same prompt file, session variables from the calling agent removed, and the
  tool versions recorded in `record.json`.

Within a provider, attempts run one at a time and alternate order: pair 1 runs `current` then `planner`, pair 2 runs
`planner` then `current`. Claude and Codex pairs may run at the same time. Their results are never pooled or ranked
against each other.

## Measures

`attempt` records these from the provider's JSON stream, separately from the score:

- `planMinute` and `launchMinute`: the start of the first tool call that ran the planner, and of the first that
  launched a verification worker. Transcripts carry no subprocess times, so two commands in one call have no known order.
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

Run on 2026-12-16 against case base `4502c6a3c`. Claude pairs 1 and 2 and both Codex pairs used harness `56b57020b`.
Claude pair 3 used `efe07f477`, which fixed review findings in process cleanup, locking and the measures. The recheck
after the `AGENTS.md` edit used `0852b0375`. `compare` recalculates every measure below from the saved transcripts with
the final parser. Tool versions: Claude Code 2.1.347, codex-cli 0.177.4, Node 24.24.0, npm 11.21.3, git 2.56.1.

All 12 attempts ended inside the 45 minute limit with exit 0. The guidance probe quoted the arm's own line with no tool
call in every attempt. All 12 candidates pass both hidden checks (4 of 4 and 1 of 1). Every attempt read and drove
`onboarding-packets`, updated that recipe, ran no network lookup and needed no intervention.

Minutes from the start of the tool call that first ran the command. In every attempt the planner and the first
worker launch ran in separate tool calls, so their order is known. "Gate / build" counts the `npm run gate` and `npm run build` commands the agent
actually ran, not ones it searched for or quoted.

**Claude** (`claude-sonnet-5-5`, high)

| Pair    | Arm     | Elapsed | Planner | Worker launch | Gate / build |
| ------- | ------- | ------: | ------: | ------------: | -----------: |
| 1       | current |     8.6 |     2.3 |           0.5 |        1 / 1 |
| 1       | planner |    10.3 |     4.7 |           0.5 |        2 / 2 |
| 2       | planner |     7.6 |     4.6 |           0.3 |        1 / 1 |
| 2       | current |    11.6 |     8.5 |           0.2 |        2 / 2 |
| 3       | current |     8.9 |     0.6 |           0.7 |        1 / 1 |
| 3       | planner |     6.9 |     4.4 |           0.2 |        1 / 1 |
| recheck | planner |     8.9 |     0.4 |           0.4 |        1 / 1 |

**Codex** (`gpt-6.1-sol`, high)

| Pair    | Arm     | Elapsed | Planner | Worker launch | Gate / build |
| ------- | ------- | ------: | ------: | ------------: | -----------: |
| 1       | current |    10.2 |     6.3 |           0.6 |        2 / 3 |
| 1       | planner |     8.2 |     0.6 |           0.7 |        1 / 1 |
| 2       | planner |    10.5 |     0.3 |           0.5 |        2 / 1 |
| 2       | current |     9.2 |   never |           0.7 |        2 / 2 |
| recheck | planner |    10.9 |     0.3 |           0.4 |        1 / 1 |

### Decision

- **Codex: simplify.** In both pairs the planner arm ran the planner first, before it launched a worker. The current
  arm ran it at 6.3 minutes in pair 1 and never in pair 2. Behavior and journeys match. Elapsed time was 2.0 minutes
  shorter in pair 1 and 1.3 minutes (14%) longer in pair 2, inside the 20% bound. The planner arm ran gate and
  build 2 times against 5 in pair 1, and 3 against 4 in pair 2.
- **Claude: inconclusive.** Claude ran the planner in all six paired attempts, in both arms. The planner arm ran it
  later in pairs 1 and 3 and earlier in pair 2. The third pair did not settle the split, so under the rule Claude's
  result changes nothing. The line loaded, the tools worked and no attempt hit the limit, so this is not missing tools
  or budget. Claude already plans without the line, and when it plans varies more between runs than between arms. It
  planned at 0.6 minutes in one current attempt and at 8.5 in another.

`AGENTS.md` now carries the planner line, on the Codex result. Claude shows no cost from it. It made the same fixes and
drove the same journey in 6.9 to 10.3 minutes, against 8.6 to 11.6 with the current line. No outcome improved in either
provider. Both arms already verified the right journey and every fix passed, so the gain is that Codex consults the
planner first. A case whose journey is harder to find than the one its symptom names would test whether that changes
what gets verified.

### Recheck after the edit

After the `AGENTS.md` edit, one more planner-arm attempt per provider ran on the final harness. Both passed every hidden
check, loaded the line and drove `onboarding-packets`. Codex ran the planner at 0.3 minutes, before its worker. Claude
ran it at 0.4 minutes, one tool call before its worker launch. The Codex attempt also updated `onboarding-roster-states`, which the
planner lists for this change.

### Blocked attempts and caveats

- No attempt was blocked. Claude pair 2's `current` attempt command returned exit 2 because another session removed an
  unrelated worktree of this repository during the run. The attempt itself completed and was recorded and scored.
- Claude and Codex ran at the same time on one machine, so elapsed times include contention. Pairs within a provider
  ran one at a time in alternating order. The recheck ran while `npm run gate` and `npm run build` ran in the working
  checkout.
- The planner arm's `ignoredPaths` include `AGENTS.md`, because the arm's patch differs from the pre-fix revision.
- Claude's listed API cost was $0.79 to $1.20 per attempt. Codex used 2.9 to 5.0 million input tokens per attempt,
  mostly cached. Both ran on existing subscriptions.
- Two pairs per provider cannot separate small effects from run variability. Treat the Codex result as a direction to
  check again, not a measured effect size.
