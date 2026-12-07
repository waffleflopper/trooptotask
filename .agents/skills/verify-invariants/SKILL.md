---
name: verify-invariants
description: 'Check a change against the catalog of implicit invariants TroopToTask relies on (authorization, calendar, personnel, organization and identity, training and readiness, onboarding and workflows, shared utils, database). Use when a change touches code a check imports, to fix a pinned counterexample, or to add an invariant.'
---

# Verify invariants

An implicit invariant is a promise the code relies on but neither the type system nor a database constraint enforces. Examples: "a group scope never sees outside its groups", "re-importing an exported roster finds the same people", "a closed onboarding accepts no more step changes". Each invariant here has one executable check and one verdict.

## Verdicts

- **PROVEN**: the check covers every input in a stated finite domain (exhaustive enumeration), or the property follows from a short argument recorded in its findings row. The test name or the row states the domain.
- **HOLDS (tested)**: a fast-check property found no counterexample in its runs. Bounded evidence, not proof.
- **COUNTEREXAMPLE**: a concrete input breaks the invariant in the current code. The check pins the exact wrong output, so it is green today and turns red when someone fixes or changes the behavior.
- **INCONCLUSIVE**: the check could not settle it. The row says why.

## Run

```sh
npx vitest run .invariants.test                                       # all 32 TypeScript check files, about 5 s
python3 scripts/ci/database.py --sql-test invariants_database.sql     # disposable stack, several minutes
python3 scripts/ci/database.py --sql-test invariants_onboarding.sql
```

`npm run gate` runs the TypeScript checks. CI runs the SQL checks through `npm run db:test` inside the full `scripts/ci/database.py` run. `npm run test:db` (`--contracts`) skips them. `scripts/ci/database.py` builds its own disposable stack. Never point a check at existing local data or the remote database.

## Does my change touch a check?

A check covers the modules it imports. Some import a module by path and some import its exports through a feature barrel such as `$features/personnel`, so search both ways. For a barrel such as `src/features/personnel/index.ts`, the path search uses its folder, `features/personnel`:

```sh
file=src/features/personnel/import/personMatching.ts
names=$(grep -oP '^export (declare )?(async )?(function\*?|const|let|class|abstract class|interface|type|enum) \K\w+' "$file" | paste -sd'|')
path=$(echo "${file#src/}" | sed -E 's/\.(ts|js)$//; s#/index$##')
grep -rl "$path" --include='*.invariants.test.ts' src
[ -n "$names" ] && grep -rlwE "$names" --include='*.invariants.test.ts' src
```

SQL checks cover `supabase/current-schema.sql`. Re-run them after any migration that touches `rating_scheme_entries`, `daily_assignments`, `groups`, `personnel`, `onboarding_step_progress`, `personnel_onboardings`, RLS policies or their triggers.

## When a check goes red

1. **A pinned counterexample went red.** Your change altered the pinned behavior. If you fixed the bug, move every case pinned for that ID out of `describe('counterexamples')`, assert the invariant itself, set the findings row's verdict to PROVEN or HOLDS, and remove that ID from its catalog row below. Delete the catalog row only when no ID is left in it, and otherwise keep its description true for the IDs that remain. If you did not mean to change it, you have a regression.
2. **A PROVEN or HOLDS check went red.** Shrink the fast-check output to the smallest input and read it in the code's terms. If a real caller can send that input, it is a bug in your change. If the invariant no longer describes intended behavior, change the check and its row in the same commit and say why in the commit message.
3. Never weaken a property until it passes, and never change product code only to make a check pass.

## Adding a check

Copy the shape of `src/tests/invariants/dayNumber.invariants.test.ts`.

1. Name the data shape and the code that relies on it (`file:line`). Call the real code, never a copy of it.
2. Prefer exhaustion when the domain is finite and runs in a few seconds (roles x capabilities, states x events, every day in a range). That earns PROVEN.
3. Otherwise write a fast-check property over inputs a real caller can send. A counterexample must be reachable through a form, import file, database row or URL. Bias generators toward boundaries, since uniform random dates rarely land in a warning window.
4. A check that depends on the viewer's time zone sets `process.env.TZ` itself and restores it afterwards. See `inDaylightSavingZone` in `src/features/training/training.invariants.test.ts`.
5. Prove it can fail. Break the guarded code (drop a guard, flip a comparison, reorder a step) and see the check go red. Run a mutation only on a file with no other changes (`git diff --quiet -- <file>` exits 0), or in a disposable worktree. Restore with `git checkout -- <file>` only in that case, since it discards every uncommitted edit in the file. See the check green again. For SQL, add a scratch migration under `supabase/migrations/`, run `--sql-test`, then delete it. Only a failing pgTAP assertion counts as red. A `Generated database files differ from migrations` error after every assertion passed is schema drift, which a schema-changing scratch migration always causes.
6. Put the file in the module whose private files it imports (`src/features/<module>/<name>.invariants.test.ts`), or in `src/tests/invariants/` when it imports only shared code. `npm run governance:check` enforces this.
7. Add a row to the area's findings file: ID, invariant in one plain sentence, relied on at, verdict, check, harm or counterexample, and the mutation that turned it red.

## Findings

One file per area in `findings/`: `access.md`, `calendar.md`, `personnel.md`, `organization-identity.md`, `training.md`, `onboarding-workflows.md`, `utils-server.md`, `database.md`. Each lists every invariant with its evidence, then the candidates not checked and why.

## Open counterexamples

Ranked by harm. The harm assessment is inferred from the code, not measured in production.

| Rank | ID                                                                                                                                            | What breaks                                                                                                                                                            |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | DB-C2                                                                                                                                         | Deleting a Person or Group leaves its `daily_assignments` row. The slot is then locked for everyone until someone with the service role deletes the row.               |
| 2    | U-LOG-1..5                                                                                                                                    | `sanitizeErrorForLog` lets parts of emails, card numbers, SSNs and Postgres key values reach server logs.                                                              |
| 3    | U-CD-1                                                                                                                                        | Exporting a person whose name has a character above U+00FF (`O’Brien`, `Nguyễn`) returns a 500, because the filename goes raw into `Content-Disposition`.              |
| 4    | PER-1, PER-4, PER-5                                                                                                                           | Re-importing an exported roster creates duplicate people or reports ambiguous matches: `\|` in group names, `HQ` vs `A Company / HQ`, and full path vs leaf name.      |
| 5    | ON-C1                                                                                                                                         | A completed or cancelled onboarding still accepts step changes, in TypeScript and in the database.                                                                     |
| 6    | DB-C3                                                                                                                                         | An owner of two Organizations can move a Group between them, leaving the first Organization's scopes and assignments pointing at the other Organization's Group.       |
| 7    | R-C1..R-C4, DB-C1                                                                                                                             | Rating Scheme accepts self-rating, rating cycles and periods that end before they start.                                                                               |
| 8    | CAL-01, CAL-02                                                                                                                                | A DA-6 reason and the time-away split depend on row order. The database orders rows by id, a random UUID, so which status gets credit is decided by arbitrary row ids. |
| 9    | PER-2                                                                                                                                         | Rank sort knows only Army ranks, so Navy and Air Force units sort wrong.                                                                                               |
| 10   | ACC-01                                                                                                                                        | `PATCH` on org API routes gets the 60-per-minute catch-all instead of the 30-per-minute write budget.                                                                  |
| 11   | ID-C1                                                                                                                                         | `validatePassword` counts UTF-16 units, so passwords up to 141 UTF-8 bytes pass a check meant for bcrypt's 72-byte limit.                                              |
| 12   | CT-C1, CT-C2, T-C2                                                                                                                            | A rounded readiness percent disagrees with its threshold band. 199/200 shows 100%.                                                                                     |
| 13   | T-C3                                                                                                                                          | An optional training type marks a Soldier expired on the delinquent list while their own readiness list is empty.                                                      |
| 14   | ON-C2, ON-C3, R-C5                                                                                                                            | Duplicate paperwork stage names complete a step early. Unordered template steps list differently per view. The Extended Annual warning uses 30.44-day months.          |
| 15   | S-SAN-1, S-SAN-2                                                                                                                              | `sanitizeString` can store a trailing space or half an emoji.                                                                                                          |
| 16   | CAL-03, D-RANGE-1, D-PARSE-1, D-TILE-2                                                                                                        | Zones whose clocks jump at midnight, or fall back past it, lose or overlap part of a day.                                                                              |
| 17   | DB-C4, PER-3, PER-6, PER-7, D-C1, D-RET-4, R-C6, T-C1, ID-C2, U-XLSX-1, U-DEFER-1, CAL-04, CAL-27, ACC-28 and the `dayNumber` counterexamples | Low harm or latent today. Each findings row says why.                                                                                                                  |

## Sync

Last confirmed against the code at commit `6247564a7` plus the checks in this skill's commit. After a change to covered code, re-run the checks. Move this line forward only after confirming that the checks still describe the code.
