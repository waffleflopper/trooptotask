---
name: purge-low-signal-tests
description: 'Re-run the low-signal test purge over the Vitest files that gained cases since the last purge, then open one PR. Use for /purge-low-signal-tests, optionally with "all" or a git ref.'
disable-model-invocation: true
---

# Purge low-signal tests

Robert runs this now and then after merges. Haiku workers apply [criteria.md](criteria.md) to every Vitest file that gained a test case since the last purge. You review what they cut, clean up and open one PR. Nothing merges without Robert.

The argument picks the scope. With none, the scope is every file that gained a case since the last commit whose subject starts with `test: purge low-signal tests`. `all` takes every test file, and a git ref takes the files that gained a case since that ref. `*.contract.test.ts` and `*.invariants.test.ts` files are never in scope. [verify-invariants](../verify-invariants/SKILL.md) owns the invariant files.

## Steps

1. Start a branch from `origin/main` with a clean tree. Write scratch files to the session scratchpad.
2. Run `node .agents/skills/purge-low-signal-tests/purge.mjs scope [all|<ref>] > <scratch>/scope.json`. If it lists no files, tell Robert and stop.
3. Run `npx vitest run --maxWorkers=2` under `time` and record the wall time and the `Test Files` and `Tests` lines. Two workers match a CI runner.
4. Run the Workflow tool with `scriptPath` set to the absolute path of `purge.workflow.js` and `args` set to `{ root, criteria, batches }`. `root` is the absolute repo path, `criteria` is the absolute path of `criteria.md`, and `batches` comes from `scope.json`. Rerun `missingBatches` with `resumeFromRunId`, and the `unreported` files as a new batch. Without the Workflow tool, start one Haiku worker per batch with the prompt in `purge.workflow.js`.
5. Review every DELETED or TRIMMED file under `auth`, `identity`, `access`, `admin`, `audit`, `api`, `server` or `hooks`, and every file named for passwords, MFA, invites, members or rate limits. Read what went with `git diff HEAD -- <file>`. Restore a file with `git checkout HEAD -- <file>` when it dropped a case the Keep list covers. Workers over-cut security tests in every past run.
6. Clean up until each command passes:
   - `npm run knip`: delete the test helpers and fixtures it reports as unused.
   - `npm run governance:check`: remove `scripts/module-boundaries.json` entries for deleted files, and lower each `scripts/test-budget.json` number it reports as fallen.
   - `node .agents/skills/purge-low-signal-tests/purge.mjs refs`: edit each doc or feature recipe line that names a deleted test.
7. Run `npm run gate`. Build on Node 24 with `PATH="$(dirname "$(mise exec node@24 -- which node)"):$PATH" APP_PUBLIC_ORIGIN=http://127.0.0.1:4173 npm run build`.
8. Rerun the step 3 command and compare. The difference is the measured result. Name anything else that changed between the two runs.
9. Commit, push and open the PR per [operating rules](../../../docs/agents/operating-rules.md). Start the PR title with `test: purge low-signal tests`. The squash commit takes that title, and step 2 finds the next run's starting point by it.

## PR body

- Before and after for test files, tests and wall time at two workers.
- Files deleted and trimmed, with the rule letters used most.
- Each restored file and the case it kept.
- Coverage that is now gone: behavior that no remaining test checks.
