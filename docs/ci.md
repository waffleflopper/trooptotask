# Continuous integration

CI runs on GitHub-hosted `ubuntu-24.04` runners until Depot CI minutes reset; see [Switching back to Depot](#switching-back-to-depot). `main` has branch protection only while the repository is public; treat either state as normal.

## What runs

[The workflow](../.github/workflows/ci.yml) runs on PRs that target `main` or a `feat/**` or `perf/**` integration branch and carry the `run-ci` label, and on manual dispatch. Merging to `main` starts no CI run. [Dependency cache](../.github/workflows/dependency-cache.yml) saves `node_modules` on `main` when `package.json`, the lockfile, `.nvmrc`, the postinstall patch or [the install action](../.github/actions/install/action.yml) changes, and twice a week so GitHub's seven-day eviction of unused caches cannot drop it. PR runs can restore only caches from their own PR or `main`. New PR updates cancel superseded runs. CI never deploys or touches a remote database.

Without the label every job reports skipped. Add `run-ci` once hosted review of the current head has no actionable findings. The run clears the label automatically, so later pushes wait for another deliberate re-add after review is clean. Dependabot and fork PRs get a read-only token, so their label stays and CI runs on each push. Adding any other label skips every job and cannot cancel a running check.

A PR's run tests its merge with `main` as of that run. When an exact `main` commit needs CI evidence, run `gh workflow run ci.yml --ref main`, which validates everything. To rerun a PR against a newer `main`, re-add `run-ci` (on Dependabot and fork PRs, which keep the label, remove it and add it again); a job rerun reuses the old merge ref.

| Job                        | Scope                                                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Select checks              | Classifies the full PR diff, including deletions and renames, with `scripts/ci/changes.mjs`. Manual runs validate everything.                                                                                                   |
| Repository and application | Checks changed Markdown formatting with `--ignore-path /dev/null`, local links and anchors across all tracked Markdown, and whitespace. For executable changes: format check, lint, governance, Svelte and types and the build. |
| Vitest (1/2), Vitest (2/2) | For executable changes, the full Vitest suite in two shards on separate runners. Vitest assigns each file to a shard by a hash of its path.                                                                                     |
| Database contracts         | Runs when Supabase, CI tooling, package manifests or the Node version change. Fresh disposable migration replay, all SQL contracts, populated-upgrade regressions and provider probes.                                          |

Only Markdown under `docs/` and the root `README.md`, `AGENTS.md`, `CLAUDE.md` and `CONTEXT.md` skip application validation. Unknown paths run it. GitHub runners are about 2.5 times slower than Depot's, so keep timeouts generous rather than retrying.

The repository is private, so every job spends the account's free Actions minutes, rounded up per job. Parallel jobs shorten the wait, but each repeats checkout and install, about half a minute with a cached `node_modules`. Before adding a job or shard, check the added minutes against the free allowance.

Run `npm run check:docs -- --base feat/branch` to check documentation against a local integration branch. CI keeps using the PR event's base SHA.

`scripts/ci/database.py` creates a uniquely named disposable project outside the checkout with seeds disabled and unused ports, and removes exactly that project afterwards. It never reuses a local project or reads production credentials. It suppresses full `supabase start` output because it can contain credentials. A failed start prints only lines matching `error`, `toomanyrequests`, `timeout` or `denied`, with credentials redacted. It keeps the `SUPABASE_INTERNAL_IMAGE_REGISTRY` (GHCR) that the setup-cli action sets, because ECR Public rate-limits GitHub runners.

Before SQL contracts, Database contracts compares freshly generated public-schema TypeScript types and the app-owned SQL schema snapshot with the committed files. The snapshot covers app schemas only; read the [migrations](../supabase/migrations/) for triggers and policies on `auth.users` and `storage.objects`. Changes to either file select this job. Regenerate both with `mise exec node@24 -- npm run db:schema`; this command creates its own local receipt identity, replays migrations in a fresh disposable project, writes both files and cleans up without running SQL contracts. Never hand-edit the generated files.

The repository job rejects migration versions that are not 14-digit timestamps, duplicate versions and missing migration references in `scripts/ci/database.py`. Run `python3 scripts/ci/migrations.py --base origin/main` locally; PR runs use the base SHA from `GITHUB_EVENT_PATH` and reject added migrations that sort at or before that base's newest version, with instructions to rename the file and update runner references.

After fresh replay, Database contracts applies `scripts/demo-clinic/seed.sql` in a rolled-back transaction, with a fictional Organization and rank catalog. Changes to the seed select this job.

## Vercel

`regions` in `vercel.json` pins functions to `pdx1` because the production database is in us-west (Oregon). The adapter's own `regions` option is not used: with Fluid compute the deployment kept the project default, `iad1`.

Vercel deploys only `main` (`git.deploymentEnabled` in [vercel.json](../vercel.json)); PR branches get no automatic preview. Create a preview only when Robert asks for one. From a checkout where `vercel whoami` succeeds, this deploys the pushed head of the current branch:

```bash
printf '{"name":"trooptotask","gitSource":{"type":"github","repoId":1152387919,"ref":"%s"}}' "$(git branch --show-current)" | vercel api /v13/deployments -X POST --input -
```

The `ignoreCommand` in `vercel.json` is also the project's hosted **Ignored Build Step**; keep the two identical. It skips a build only when every path changed since the last successful deployment is root prose Markdown, Markdown under `docs/` or `.agents/`, a `src/**/*.test.ts` file or a `scripts/**/*.test.*` file. [The fixture tests](../scripts/vercel-ignore-build.test.ts) execute the configured command.

## Switching back to Depot

Depot registers its triggers from `.depot/workflows/ci.yml` on the default branch, and the Depot Code Access connection must be active. When Depot minutes reset, move (do not copy) the workflow back to `.depot/workflows/ci.yml` and set every job to `runs-on: depot-ubuntu-24.04`, so the two services never validate the same PR. Before merging, run the exact candidate with `depot ci run --workflow .depot/workflows/ci.yml` and record the run URL and job results; after merging, confirm the automatic trigger.
