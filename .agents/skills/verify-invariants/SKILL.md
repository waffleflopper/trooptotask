---
name: verify-invariants
description: 'Check a change against the catalog of implicit invariants TroopToTask relies on (date keys, authorization, calendar, personnel, onboarding, database). Use when a change touches a file in the coverage record, to add an invariant, or to re-run the counterexample suite.'
---

# Verify invariants

An implicit invariant is a promise the code relies on but neither the type system nor a database constraint enforces. Examples: "a date key always has a four-digit year", "a scope set never grants more than its parent", "two lanes never overlap on one day". Each invariant here has an executable check and one verdict.

## Verdicts

- **PROVEN**: the check covers every input in a stated finite domain (exhaustive enumeration), or the property follows from a short argument written next to the test that cites the code. State the domain.
- **HOLDS (tested)**: a fast-check property found no counterexample in its runs. This is bounded evidence, not proof. Say so.
- **COUNTEREXAMPLE**: a concrete input breaks the invariant in the current code. The test pins the exact wrong output under a `describe('counterexamples')` block, so it stays green today and turns red when someone fixes or changes the behavior. Never weaken a property until it passes. Never change product code to make a check pass.
- **INCONCLUSIVE**: the check could not settle it. Say why.

## Run

```sh
npx vitest run src/tests/invariants          # TypeScript invariants, fast-check 4
npm run test:db                              # database invariants in supabase/tests/invariants_*.sql, disposable stack
```

`npm run test:db` builds its own disposable stack. Never point it at existing local data, and never touch the remote database.

## Writing a check

Copy the shape of `src/tests/invariants/dayNumber.invariants.test.ts`.

1. Name the data shape the invariant is about and cite the function that relies on it (`file:line`).
2. Call the real code. Never re-implement the function under test in the test.
3. Prefer exhaustion when the domain is finite and small enough to run in a few seconds (roles x permissions, enum states x events, every day in a year range). That earns PROVEN.
4. Otherwise write a fast-check property over generated inputs that the code can actually receive. A counterexample must be reachable: say how a real caller or user gets the input there (form, import file, database row, URL). An unreachable input is a note, not a finding.
5. Prove the check can fail. Break the guarded code on purpose (drop a guard, flip a comparison, reorder a step), watch the check go red, then restore the file with `git checkout -- <file>` and confirm it is green again.
6. Keep each file under 5 seconds. `npx prettier --write` and `npx eslint` the file before handing back.

## Fences for delegated workers

- Write only the files your brief assigns: `src/tests/invariants/<area>*.invariants.test.ts`, `supabase/tests/invariants_<area>*.sql`, and `.agents/skills/verify-invariants/findings/<area>.md`.
- Never edit product code except for the temporary mutation in step 5, which you revert at once.
- Run no git command other than `git checkout -- <file>` on a file you mutated, `git diff`, and `git status`.

## Findings file

`.agents/skills/verify-invariants/findings/<area>.md` holds one row per invariant:

| ID | Invariant (one plain sentence) | Relied on at | Verdict | Check | Harm if broken / counterexample in the code's words | Mutation that turned it red |

Then a short "Candidates not checked" list with the reason for each.

## Coverage record

Sync commit: `1a2d46b70`. The coverage table below lists which files each check describes. When a change touches one of them, re-run the check. Move the sync commit forward only after confirming the checks still describe the code at the new commit.

| Check                                               | Covers                       |
| --------------------------------------------------- | ---------------------------- |
| `src/tests/invariants/dayNumber.invariants.test.ts` | `src/lib/utils/dayNumber.ts` |
