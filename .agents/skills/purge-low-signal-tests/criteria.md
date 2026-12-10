# Purge rules

A test earns its place only if a realistic bug would make it fail and nothing else would catch that bug: types, lint, svelte-check, knip, a contract test or another kept test. Every file costs import, transform and environment time on every CI run, even when its cases are fast. Deleting a whole file saves the most.

## Delete

Delete the case, or the whole file when nothing is left worth keeping.

- **A. Timers.** Fake-timer advancing, debounce and throttle, delays, transition durations, polling, retry backoff, "after N ms" assertions.
- **B. DOM and framework basics.** Something renders, text or an icon appears, classes, styles, aria attributes, focus and tab order, keyboard handling on ordinary controls, input values, a dialog, menu or popover opens or closes, disabled, empty and loading states, row counts, markup snapshots.
- **C. What types prove.** Return shapes, field presence, constants equal to literals, enum membership, props passed through, type guards on typed input, re-exports, config objects.
- **D. Trivial logic.** Formatting and string helpers, sort, filter and map wrappers, label lookups, pluralization, simple date formatting, clamps, id generators, one-branch helpers.
- **E. Mock echoes.** Asserting a mock received what the test itself passed, call order or counts, render counts, store internals, private helper calls.
- **F. Implementation pinning.** Private helpers, internal data structures, regex greps of app source that are not security or governance guards, tests that fail on a refactor with no behavior change.
- **G. Duplicates.** The same behavior at several layers, or near-identical cases varying one trivial input. Keep one representative case.
- **H. Test tooling.** Tests of test-support helpers, stubs, fixtures and dev-script output.

## Browser-environment files

Files with `// @vitest-environment happy-dom` or `jsdom` are the most expensive per file. Keep a case only when it does one of these:

1. Asserts the exact data a save, delete, import or submit sends: field values, ids and scope.
2. Asserts that a reply for another Organization, or a stale reply for an earlier request, is not shown or applied.
3. Asserts a computed value that would be silently wrong, such as who is due, a readiness total or a date range, and no node-environment test in the same feature folder already covers it. Check with `ls` and `grep`.

Delete every other case, including navigation, toasts, copy, retry and error states. Delete role-based hiding of controls too, because the server enforces permissions. Delete the whole file when it keeps fewer than two cases, or when every kept case repeats a server test.

## Keep

- Authorization, permissions, privilege and scope checks, Organization and Group isolation, platform-admin boundaries, invites and step-up.
- Authentication and security: sessions, passwords, MFA, tokens, setup links, origin, CSRF and redirect checks, log and input sanitization, rate limits, cron authorization, audit writes.
- Server actions, API routes and adapters: validation that rejects bad input, and the exact payload or query sent to Supabase or another service.
- Silent data correctness: calendar and availability date math, training expiry and status, rating scheme, staffing, imports and exports, deletion and retention, onboarding progression, ordering.
- A regression test for a specific non-trivial bug.
- Repo guards: module boundaries, custom ESLint rules and governance. Trim each rule to one passing and one failing case.

When unsure about a case in A to H, delete it. When unsure about a case under Keep, keep it.

## Editing

- Edit only the files in your batch. Other workers edit other files at the same time.
- Whole-file delete: `git rm -q <file>`.
- Trim: remove whole `it`/`test` blocks and any `describe` left empty, then the imports, mocks, helpers and fixtures nothing uses anymore. Don't rewrite kept tests. Don't touch non-test files.
- After trimming, run `npx vitest run <file> --maxWorkers=1` and `npx eslint <file>`, and fix what you broke. If the file still fails after two attempts, `git checkout -- <file>` and report it as KEPT.
- Never run `git commit`, `git stash`, `git reset`, `git checkout .`, or any command that touches files outside your batch.
