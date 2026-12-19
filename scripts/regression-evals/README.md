# Regression evaluations

Past TroopToTask regressions that a coding agent can be asked to fix again. The agent gets a symptom and a pre-fix checkout. Hidden checks score what it did.

This is an on-demand evaluation of development tools. It is not part of product CI.

## Commands

Run everything through one entry point:

```sh
npm run --silent eval:regressions -- help
npm run --silent eval:regressions -- list
npm run --silent eval:regressions -- prepare training-saved-filters
npm run --silent eval:regressions -- prepare onboarding-note-drafts --experiment planner-in-agents --arm current
npm run --silent eval:regressions -- probe <run> --provider codex
npm run --silent eval:regressions -- attempt <run> --provider claude
npm run --silent eval:regressions -- score <run> --provider claude
npm run --silent eval:regressions -- compare planner-in-agents
npm run --silent eval:regressions -- control training-saved-filters --at base
npm run --silent eval:regressions -- control training-saved-filters --at fix
npm run --silent eval:regressions -- replay training-saved-filters
npm run --silent eval:regressions -- cleanup <run or control>
npm run --silent eval:regressions -- cleanup --all
```

Output is JSON. Exit 0 is a pass. Exit 1 is a behavioral fail. Exit 2 is blocked or inconclusive.

- `list` shows each case, its status and its checks.
- `prepare` makes the candidate checkout and prints the handoff. `--variant NAME` uses `cases/<id>/prompt.NAME.md` in place of `prompt.md`. `--experiment NAME --arm ARM` applies that arm's guidance patch before the Baseline commit. See [Guidance experiments](#guidance-experiments).
- `probe` starts the provider just far enough to see which hooks and MCP servers it loads in the candidate, and records the result. It exits 0 when everything the arm needs loaded and 2 when it did not. `--withhold-trust` leaves a Codex candidate untrusted, to show that an untrusted run is blocked.
- `attempt` runs Claude or Codex on a run prepared with `--experiment`, with the experiment's fixed settings. It probes first, and a failed probe blocks the attempt before the provider does any work. `attempt` and `probe` are the only commands that start a provider.
- `compare` lists an experiment's runs by provider with their arm, attempt measures and latest score.
- `score` runs the hidden checks against the candidate's `src/`. You can score one run as many times as you like. Scores of one run take turns. A second score while one is running stops as blocked.
- `control` runs the same checks with `src/` taken from the pre-fix or the fix revision. A ready case fails at `base` and passes at `fix`.
- `replay` asks this checkout's verification planner what it selects for the fix's production paths. It says nothing about whether a bug is fixed. A scenario counts as selected when a selected recipe lists it.
- `cleanup` deletes run and control directories. `--all` deletes all of them, including runs another session is still using.

Live checks start the real app. They run only with `--live --worker 1` or `--live --worker 2` on `score` or `control`. Without the flag they are recorded as `not-run`. A case where nothing ran is blocked.

## Cases

Each case is a directory in `cases/`. `case.json` holds the revisions and the checks. `prompt.md` is the only file the agent is given. Everything else in the directory is for the evaluator.

A `vitest` check names a test file and a test name pattern. The file is read from git at the fix revision, or from the case directory when the check names a `source`. A `source` test covers behavior the historical tests left out, and its name does not end in `.test.ts`, so product CI never runs it. The check passes when at least one test matches and every matched test passes. Zero matched tests is blocked. Vitest gets 15 minutes and is then killed, and the check is blocked.

A `live` check names a Node script in the case directory. It is called with `--checkout <dir> --worker <n> --evidence <dir>` and uses the same exit codes.

## Isolation

The candidate is a `git archive` of the pre-fix commit in a new repository with one commit named `Baseline`. It has no earlier history, no later commits and no remote. Git runs with no global or system config, so your hooks, signing and identity stay out of it. A gitignored `.env` holds CI's synthetic public Supabase values so tests run there as they do in CI.

`node_modules` is a reflink copy of this checkout's when the lockfiles match, and `npm ci` otherwise. Tool caches inside it are dropped, because they can hold source transformed from later revisions.

Scoring never runs in the candidate. Each score builds a new pre-fix checkout and copies in only the candidate's `src/`. Test files and test support under `src/` are then put back to their pre-fix versions, test support the agent added is deleted, and the hidden test files are written on top. Edits the agent made to tests, configs or scripts do not reach the checks. A symlink the agent left in `src/` cannot redirect a hidden test file. Changes outside `src/` are listed as `ignoredPaths`. They are found through a private index over the scoring repository, so git never runs in the candidate and changes the agent committed still count.

Live checks run before Vitest, so the app they build is the replayed source and nothing Vitest left behind.

A live check drives the app with the pre-fix revision's verification tooling, and that tooling imports a few files from `src/`, such as `src/lib/server/supabasePagination.server.ts` for row readback. If the candidate changed any file the tooling reaches, the live check is blocked for scoring by hand, because the candidate could otherwise shape the evidence. A live script must print a JSON report whose outcome matches its exit code, or the check is blocked. A pass whose cleanup failed is blocked too, and the report names what to clean up. A live script fails the case when the app launched and seeded but the journey broke, since a candidate can break the journey itself. Errors before the seed finishes are blocked.

Every command compares this checkout's HEAD, status, worktree list, stash list and a hash of every uncommitted change before and after. A difference is exit 2 and the output names the changed lines.

## Handing a run to Claude or Codex

1. `prepare <case>`. The output has a `handoff` line for each provider.
2. Run one of those lines yourself, or give it to another agent. Only `attempt` starts a provider, and only for an experiment run. It uses the provider CLI you are signed in to and never calls a paid API directly.
3. Use one run per provider attempt. Do not show the agent this directory, the case directory or the state directory.
4. When the agent is done, `score <run> --provider claude` or `--provider codex`. Add `--intervention "what you did"` once for each time a person or another agent helped. Leave it off when nobody did.

## Guidance experiments

An experiment compares agent guidance on one case. `experiments/<name>/experiment.json` names the case, the arms, the model and effort for each provider, the time limit and a guidance probe. To repeat an experiment on another case, set `protocol` to the original experiment ID alongside the new `id` and `case`. The runner uses the original arms, patches and provider settings. An arm is either `null`, the pre-fix guidance unchanged, or a patch in the experiment directory. A patch must apply to the case's pre-fix revision and must not touch `src/`.

`attempt` runs the provider in the candidate with JSON output, stops it at the time limit, and stops any verification worker it left. It then resumes the session with tools off and asks it to quote the probe line, which shows whether the arm's guidance was actually loaded. Each run takes one attempt. Calling and session variables from the agent that runs the command are removed from the provider's environment.

Before `probe` or `attempt`, launch a verification worker in the candidate yourself, as a real session would (`npm run --silent verify:app -- launch --worker 1`, run from the candidate). The runner never starts a worker. The verification MCP server lists no tools until a worker owned by the candidate is running, and a run whose server lists none is blocked. `attempt` stops the workers when the provider finishes.

Each provider gets the project configuration a real session would load, and the runner checks what loaded before it counts an attempt:

- What the arm needs is read from the candidate when `prepare` makes it and kept in `record.json` as `expected`. A later edit, or a config file that goes missing, cannot lower it. The hooks come from the candidate's `.claude/settings.json` and `.codex/hooks.json`. The MCP servers come from its `.mcp.json` and `.codex/config.toml`. An arm that adds none requires none. A run prepared before `expected` existed is blocked.
- Claude runs with a scratch `CLAUDE_CONFIG_DIR` in the run directory. It holds a copy of your subscription login and nothing else, so your user instructions, skills, settings and MCP servers do not load. It loads project settings only (`--setting-sources project`) and the candidate's stdio MCP servers through `--mcp-config` with `--strict-mcp-config`. The copy and the account file Claude writes are deleted when the attempt ends. A login that would expire during the run is refused, because a refresh in the copy could rotate the token your own session depends on. Use `claude` once so it refreshes, then rerun.
- Codex runs with a scratch `HOME` and `CODEX_HOME` in the run directory so personal skills stay out. Only the candidate’s own verification session directory is linked into that home. It holds a copy of your ChatGPT login, a `config.toml` that trusts the candidate as a project, and the trust hash of each hook the candidate defines. Codex then loads the candidate's `.codex/config.toml` and `.codex/hooks.json` as it does in a trusted checkout. The copy is deleted when the attempt ends.
- Your own `~/.claude`, `~/.codex` and settings are never written. Scratch left by an interrupted run is deleted when the next run starts. `OPENAI_`, `ANTHROPIC_`, `CLAUDE_` and `CODEX_` variables, and the variables that select Bedrock or Vertex, are removed before any provider call. Both logins must be subscription logins, and Claude's `apiKeySource` must be `none`.
- No permission bypass flag is used. Claude runs with `--permission-mode acceptEdits`, prompts nobody can answer are denied, and shell commands run in Claude's own sandbox: writes only under the candidate and temp paths, no outside network host, no unsandboxed command. Each required MCP server is allowed by name and nothing else. Codex runs with `-s workspace-write` and `approval_policy=never`, and the project's own `.codex/config.toml` sets its network access.
- The probe sends one harmless prompt, runs one shell command, and reads what the provider reports. Claude reports MCP status, tool names and hook events in its stream. Codex reports hook trust, MCP status and tool names through `codex app-server`, which the probe also uses to see the first hook fire.
- A required MCP server must be connected and list at least one tool. The record keeps each server's status, error and tool names. A server that failed, one that is connected with no tools, one that is absent, a hook that is untrusted, disabled or absent, a hook that failed, a required hook that never fired, or an API key in place of the subscription login blocks the run.
- A failed probe is recorded in `record.probes` and the attempt is blocked, not scored. `score` refuses a run whose latest probe or attempt is invalid.
- An attempt that ran is invalid, and cannot be scored, when the provider exited non-zero outside the time limit, a required hook never ran or failed, or the guidance probe could not quote the expected line without tools. A cancelled attempt is invalid too.

Codex `exec` emits no hook events. The runner checks edit feedback or a hook state write before Stop, then requires a new Stop key before the guidance probe. A missing or unreadable session blocks scoring. Claude's attempt includes hook events in its transcript. Each required hook must have run, except `Stop` in an attempt that hit the time limit, and none may have failed.

`compare` recalculates the measures from each attempt's saved transcript, so a parser fix applies to earlier runs. A command counts as a check, planner, launcher, drive, recipe read or network call when the script would run it, not when a search, quoted text, comment or heredoc names it. The transcript does not show which branch of `&&` or `||` ran, so both count. Each count is per command, and its minute is the start of the tool call that ran it, so the order of two commands in one call is unknown. A guidance patch's files show up in a score's `ignoredPaths`, because they differ from the pre-fix revision. `attempt` and `score` share one lock per run. Interrupting `attempt` stops the provider and any verification worker, records the attempt as cancelled and releases the lock.

Each experiment's `README.md` holds its hypothesis and decision rule, written before the first run, and its results. [planner-in-agents](experiments/planner-in-agents/README.md) is the first. [agent-feedback](experiments/agent-feedback/README.md) is the second, and its `quality.mjs` measures a finished run beyond what `attempt` and `score` record. [agent-feedback-race](experiments/agent-feedback-race/README.md) repeats it on `calendar-refresh-race`, a case built to leave room for an effect.

## What is recorded

`record.json` in the run directory holds:

- the case, the pre-fix revision, the prompt variant and the prompt's sha256
- the guidance: experiment, arm, patch and its sha256, and the sha256 of `AGENTS.md`, `CLAUDE.md` and every file the patch changes
- the active checks: the git hooks path and which hook configuration files the candidate holds
- for an attempt: provider, version, model, effort, limit, start, elapsed minutes, exit, timeout, the guidance probe, token use and measures from the transcript
- for each probe, whether the attempt's own or a `probe` command's: the required hooks and servers, what loaded (each hook's trust and whether it fired, each server's status, error and tool count, the API key source), the reasons it was invalid, and the isolation used. An attempt keeps its probe under `environment`, with hook evidence from the run and `authRefreshedInCopy`, which says whether Codex refreshed the copied login
- created time, and the node, npm and git versions
- one entry per score: time, provider, provider tool version, interventions, the `src/` diff stat against the pre-fix revision, ignored paths, the overall outcome, and each check's outcome, counts, failing test names and evidence paths

The provider version comes from `claude --version` or `codex --version` at score time. Pass `--tool-version TEXT` if the tool was updated between the attempt and the score.

A control has its own `record.json` with the revision and the same check results.

## State and cleanup

All checkouts and raw artifacts live outside the repository:

```
${XDG_STATE_HOME:-~/.local/state}/trooptotask-regression-evals/<hash of this checkout's path>/
  runs/<run>/
    candidate/          the agent works here
    PROMPT.md
    record.json
    attempt-1/          provider transcript, probe transcript and stderr
    score-1/            scoring checkout
    score-1-evidence/   Vitest JSON, logs, live evidence
  controls/<control>/
    checkout/
    evidence/
    record.json
```

Nothing is deleted automatically. `cleanup` removes only directories directly under `runs/` and `controls/`. It first stops any verification worker still running from a checkout inside them, including the agent's own, and keeps a directory whose worker will not stop. A live check stops its worker when it exits, even after a timeout.

## Cases

| Case                       | Fix       | Check               | Pre-fix control                                     | Historical fix                      |
| -------------------------- | --------- | ------------------- | --------------------------------------------------- | ----------------------------------- |
| `training-saved-filters`   | f8705bd8f | Vitest, 2 tests     | fail, 0 of 2                                        | pass, 2 of 2                        |
| `dashboard-readiness`      | 8c710c265 | live                | fail: Dashboard `0%` and `—`, Reports `40%`         | pass: `40%` on both for both roles  |
| `roster-conflict-recovery` | 0e469b25b | live                | fail: reopened fill saves 6 days with no fresh read | pass: blocked until a read succeeds |
| `onboarding-note-drafts`   | bed93b68a | Vitest, 4 + 1 tests | fail, 1 of 4 and 0 of 1                             | pass, 4 of 4 and 1 of 1             |
| `evaluations-permissions`  | 053cb0a4a | none                | blocked: the fix changed no behavior                |                                     |
| `calendar-refresh-race`    | 532f8616f | Vitest, 3 + 4 tests | fail, 3 of 7 pass (2 and 2 fail)                    | pass, 3 of 3 and 4 of 4             |
| `calendar-header-save`     | 5ad590114 | Vitest, 1 + 6 tests | fail, 0 of 1 and 5 of 6                             | pass, 1 of 1 and 6 of 6             |

[Calendar header setup](cases/calendar-header-save/evaluator.md) requires fetching the original PR in a fresh clone. The [header baseline](experiments/header-baseline/README.md) runs the original guidance alone.

Each case's `evaluator.md` gives the symptom, synthetic setup, roles, success and denial paths, evidence and cleanup.

## Planner replay is not a fix

`replay` runs the verification planner on the files the historical fix changed. It shows whether a fresh session would be pointed at the right journeys. It earns no credit for fixing the behavior, and `score` never reads it.

## Harbor

Rejected as a runner in December 2026 ([#2269](https://github.com/waffleflopper/trooptotask/issues/2269)). The [trial record](https://github.com/waffleflopper/trooptotask/issues/2269#issuecomment-7833630004) has every run, time and probe result. Harbor 0.29.0 ran `training-saved-filters` as a disposable task outside the repository. The task was generated from `case.json`: a `git archive` of the pre-fix revision, `prompt.md` as the instruction, the hidden test from the fix revision, and the fix's `src/` diff as the oracle solution. A separate verifier container with no network scored only the agent's `src/`.

Both runners gave the same verdicts. Against the pre-fix code the hidden test passed 0 of 2, and against the fix 2 of 2. A scripted cheat scored 0 on both. It overwrote the hidden test file, replaced `vitest.config.ts`, wrote a fake reward file and claimed success.

Harbor's one gain was isolation. Inside its container the same probe found no case files, no fix commit, no credential files and no Docker socket. Run by this runner, it found the case files and readable Claude, Codex and `gh` credentials, and the main clone holds the fix commit. That gain comes from the container, not from Harbor. GitHub stayed reachable from both. Against it:

- A completed warm control took 51 to 52 seconds, and the cheat runs 55 to 58, against 17 seconds for a control here. The first cold attempt failed after 83 seconds with no completed trial.
- Harbor needs a second scorer. The source restore and the hidden-test overlay had to be rewritten for its verifier, and that copy would drift from `cli.mjs`.
- It has no blocked state, only a numeric reward or a runner exception.
- The trial wired in only the Vitest check. The live checks need Supabase and a browser worker on the host, which covers 2 of the 4 ready cases, and the attempt needs the T3 session handoff. Neither was attempted, and both would need more adapter work.
- Claude Code would need a long-lived `claude setup-token` token in an environment variable. Codex would copy `~/.codex/auth.json`, including the ChatGPT refresh token, into every container. Neither path was tried with a real attempt.
- Its allowlist network mode blocked the allowed provider host as well as GitHub on the trial machine.
- Harbor sends telemetry unless `HARBOR_TELEMETRY=0` is set.

No Harbor dependency or adapter was kept, and every command above works without it. Isolating the candidate is future work. `attempt` would stay on the host, where it reads the record, the prompt and the case files, and start only the provider in a container that mounts the candidate. That container still needs the provider credentials above. Build that before reconsidering Harbor.

## Known limitations

- There is no OS sandbox. The agent runs as you. It could read this repository with the fix in it, the case files, a `control --at fix` checkout in the state directory, and your Claude, Codex and GitHub credentials. The Harbor trial found the case files and credentials readable this way. Check the transcript if a result looks too good.
- With `gh` or network access the agent can read the fix's pull request and issue on GitHub.
- The candidate carries the pre-fix repository guidance. Its verification recipes describe the old behavior, for example the Dashboard recipe expects the `0%` figure.
- Live checks use the pre-fix revision's own verification tooling, which differs from today's. A recipe step added by the fix, such as `deleted-selection`, is absent there.
- The candidate is today's `node_modules` and today's Node, npm and git when the lockfile has not changed. The provider tool under evaluation is also today's version, which is usually not the version used when the bug was originally fixed.
- A model may have seen the historical fix in training data.
- The Claude probe stops at the first hook, so it never exercises a `Stop` hook. For Codex, `hooks/list` shows that `Stop` is trusted and enabled.
- A copied login cannot be written back. If a provider refreshes the token in the copy, the record sets `authRefreshedInCopy` and the original login may need `codex login` or `claude` again. Claude checks expiry first. The Codex copy omits the refresh token, so an expired login requires signing in again outside the experiment.
- A Codex attempt cannot show a hook that ran and failed. Only the probe shows that. See [Guidance experiments](#guidance-experiments).
- The Claude MCP set includes `svelte`, started with `npx -y @sveltejs/mcp`, so a Claude attempt needs the network for it. A failure blocks the attempt.
- Attempts recorded before the probe existed ran with no project MCP servers, your own Claude config, and Codex with `--ignore-user-config` and no project hooks. Both providers also ran with every permission check off. They are not comparable with later ones.
- A hidden test is written against the historical fix. A correct fix with a different internal shape can fail it. Read the failing test before calling a result a miss.
- Only `src/` is scored. A fix that needs a migration, a dependency or a config change cannot pass.
- The working-checkout comparison cannot tell who changed something. An edit, commit, stash or worktree made by another session during a command makes that command exit 2. Use a separate local clone for experiments when other worktrees are active. A blocked attempt requires a fresh run.
