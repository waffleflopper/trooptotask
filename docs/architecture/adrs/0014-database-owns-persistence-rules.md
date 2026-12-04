# ADR 0014: The database owns persistence rules

## Decision

Postgres is the only home of a persistence rule: which lifecycle moves are allowed, who may write or delete, what a repeated command answers, and which values a write refuses. TypeScript does not restate those rules.

Each feature pins its persistence interface with `*.contract.test.ts` files. They call the real Supabase adapter through a signed-in member's client, against a disposable stack that `scripts/ci/database.py` starts and deletes. `npm run test:db` runs them locally. The Database contracts CI job runs them after the pgTAP tests, and the scope job starts it whenever a file in the contract tests' import closure changes. `npm run gate` never needs a database.

An in-memory persistence fake stores and returns rows and enforces nothing else. A unit test that needs a refusal, or a result Postgres computes such as a change of rater, stubs the method. A test of a race between two transactions stays in pgTAP.

Rating Scheme is the first feature under this rule. Training, Personnel lifecycle and Groups, Calendar, Onboarding and the generic row store follow, one pull request each.

## Why

A fake that restates a rule lets a test pass while Postgres behaves differently. The first Rating Scheme contract run found one such gap. Deleting an entry needs an Organization admin, and the fake let any operator delete.

Testing through the adapter, not the SQL alone, also proves the mapping. Columns, error codes and the HTTP failures that users see are checked together.

## Constraints

Contract tests run only against the stack `scripts/ci/database.py` starts, which passes that stack's endpoint and keys. `src/lib/access/test-support/disposableSupabase.server.ts` also refuses a project not named `t2t-ci-db-*`, a non-loopback host and a port outside the disposable range. It cannot tell which service answers on an allowed port, so never point its variables at another database by hand.

Each test file creates its own Organizations, users and rows and never cleans them up. The stack is deleted after the run. Tests must not depend on data another file created.
