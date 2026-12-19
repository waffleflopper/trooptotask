# Continuous integration

CI runs on GitHub-hosted runners until Depot CI minutes reset; see [Switching back to Depot](#switching-back-to-depot). `main` requires the **Repository and application** summary through the `main-protection` ruleset.

## What runs

[The workflow](../.github/workflows/ci.yml) and [dependency cache](../.github/workflows/dependency-cache.yml) define the triggers, jobs and caching.

Add `run-ci` to each head once its [review](#review-coverage) has no actionable findings. Any run that does not select checks, such as a new commit or another label, fails the required **Repository and application** check before checkout instead of skipping it, because GitHub counts a skipped required check as passing. Adding another label after CI passed therefore needs `run-ci` again.

The summary requires successful scope selection and quality checks. Application changes also require Knip and both Vitest shards. Database inputs require Database contracts. Only checks that scope explicitly excludes may skip. A failure, cancellation or missing scope output blocks the PR.

A PR's run tests its merge with `main` as of that run. When an exact `main` commit needs CI evidence, run `gh workflow run ci.yml --ref main`, which validates everything. To rerun a PR against a newer `main`, re-add `run-ci` (on Dependabot and fork PRs, which keep the label, remove it and add it again); a job rerun reuses the old merge ref.

GitHub runners are slower than Depot's, so keep timeouts generous rather than retrying.

For private repositories, GitHub rounds Actions minutes up per job. Parallel jobs shorten the wait, but each repeats checkout and install, about half a minute with a cached `node_modules`. Before adding a job or shard, check the added minutes against the free allowance. A runner's two vCPUs share one physical core: format, lint, governance and svelte-check took 178s in sequence and 243s run concurrently in one job, so run CPU-bound checks in sequence.

Database contracts rejects drift in the generated public-schema TypeScript types and the app-owned SQL schema snapshot. Regenerate both with `mise exec node@24 -- npm run db:schema`. The snapshot covers app schemas only; read the [migrations](../supabase/migrations/) for triggers and policies on `auth.users` and `storage.objects`.

Database contracts also runs the `*.contract.test.ts` files with `vitest.db.config.ts`, against the same disposable stack. The scope job starts it when a migration, a database script or any file those tests import changes. Run them locally with `npm run test:db`, which replays migrations into a new stack, runs the contracts and deletes the stack.

Run `python3 scripts/ci/migrations.py --base origin/main` to check migration versions locally.

## Review coverage

Before adding `run-ci`, record who reviewed the full diff in the PR description. Use the full 40-character commit IDs for the merge base and the reviewed head. Put this line on its own, without backticks.

```text
Full review by REVIEWER | BASE_SHA..HEAD_SHA
```

Name the reviewer or model and describe the files covered, findings and fixes. A rate limit, a skip, a summary or a green status alone gives no evidence of review. If a bot misses a revision or reviews only part of it, give an independent reviewer the request, the base and head, the full diff and the verification results. Resolve findings and have the final changes reviewed. Record partial reviews separately with their ranges.

After merge, [Review record](../.github/workflows/review-record.yml) flags a missing or stale line in the PR timeline. It checks the recorded head, not the quality of the review. For the two-week audit in #2291, check each PR merged into `main` against its final head. Count a bot only when its review identifies that revision. Otherwise verify the independent review record and report gaps.

## Vercel

`regions` in `vercel.json` pins functions to `pdx1` because the production database is in us-west (Oregon). The adapter's own `regions` option is not used: with Fluid compute the deployment kept the project default, `iad1`.

Create a preview only when Robert asks for one. From a checkout where `vercel whoami` succeeds, this deploys the pushed head of the current branch:

```bash
printf '{"name":"trooptotask","gitSource":{"type":"github","repoId":1152387919,"ref":"%s"}}' "$(git branch --show-current)" | vercel api /v13/deployments -X POST --input -
```

The `ignoreCommand` in `vercel.json` is also the project's hosted **Ignored Build Step**; keep the two identical.

## Switching back to Depot

Depot registers its triggers from `.depot/workflows/ci.yml` on the default branch, and the Depot Code Access connection must be active. When Depot minutes reset, move (do not copy) the workflow back to `.depot/workflows/ci.yml` and set every job to `runs-on: depot-ubuntu-24.04`, so the two services never validate the same PR. Before merging, run the exact candidate with `depot ci run --workflow .depot/workflows/ci.yml` and record the run URL and job results; after merging, confirm the automatic trigger.

This temporary documentation edit verifies that GitHub skips unselected test jobs.
