# Regression evaluations

Past TroopToTask regressions that a coding agent can be asked to fix again. The agent gets a symptom and a pre-fix checkout. Hidden checks score what it did.

This is an on-demand evaluation of development tools. It is not part of product CI.

## Commands

Run everything through one entry point:

```sh
npm run --silent eval:regressions -- help
npm run --silent eval:regressions -- list
npm run --silent eval:regressions -- prepare training-saved-filters
npm run --silent eval:regressions -- score <run> --provider claude
npm run --silent eval:regressions -- control training-saved-filters --at base
npm run --silent eval:regressions -- control training-saved-filters --at fix
npm run --silent eval:regressions -- replay training-saved-filters
npm run --silent eval:regressions -- cleanup <run or control>
npm run --silent eval:regressions -- cleanup --all
```

Output is JSON. Exit 0 is a pass. Exit 1 is a behavioral fail. Exit 2 is blocked or inconclusive.

- `list` shows each case, its status and its checks.
- `prepare` makes the candidate checkout and prints the handoff. `--variant NAME` uses `cases/<id>/prompt.NAME.md` in place of `prompt.md`.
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
2. Run one of those lines yourself, or give it to another agent. The CLI never starts a provider and never calls a paid API.
3. Use one run per provider attempt. Do not show the agent this directory, the case directory or the state directory.
4. When the agent is done, `score <run> --provider claude` or `--provider codex`. Add `--intervention "what you did"` once for each time a person or another agent helped. Leave it off when nobody did.

## What is recorded

`record.json` in the run directory holds:

- the case, the pre-fix revision, the prompt variant and the prompt's sha256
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

Each case's `evaluator.md` gives the symptom, synthetic setup, roles, success and denial paths, evidence and cleanup.

## Planner replay is not a fix

`replay` runs the verification planner on the files the historical fix changed. It shows whether a fresh session would be pointed at the right journeys. It earns no credit for fixing the behavior, and `score` never reads it.

## Known limitations

- There is no OS sandbox. The agent runs as you. It could read this repository with the fix in it, the case files, or a `control --at fix` checkout in the state directory. Check its transcript if a result looks too good.
- With `gh` or network access the agent can read the fix's pull request and issue on GitHub.
- The candidate carries the pre-fix repository guidance. Its verification recipes describe the old behavior, for example the Dashboard recipe expects the `0%` figure.
- Live checks use the pre-fix revision's own verification tooling, which differs from today's. A recipe step added by the fix, such as `deleted-selection`, is absent there.
- The candidate is today's `node_modules` and today's Node, npm and git when the lockfile has not changed. The provider tool under evaluation is also today's version, which is usually not the version used when the bug was originally fixed.
- A model may have seen the historical fix in training data.
- A hidden test is written against the historical fix. A correct fix with a different internal shape can fail it. Read the failing test before calling a result a miss.
- Only `src/` is scored. A fix that needs a migration, a dependency or a config change cannot pass.
- The working-checkout comparison cannot tell who changed something. An edit, commit, stash or worktree made by another session during a command makes that command exit 2. Rerun it.
