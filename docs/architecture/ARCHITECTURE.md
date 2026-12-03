# Architecture

TroopToTask v1 is one SvelteKit application backed by Supabase. **Organization** is the tenancy and workspace boundary; **Group** subdivides its roster and scopes restricted access. [Authorization and provider boundaries](AUTHORIZATION_AND_PROVIDER_BOUNDARIES.md) owns the security contract.

## Standing decisions

- AI features will be gated by a subscription, likely credit based. Plans, credits and quotas are not designed yet. Any other feature is gated only when Robert explicitly asks for that gate. Never assume one.
- Retention windows, export lifecycle and audit, file size limits and batch bounds are safety limits, not entitlements. Do not turn them into plan limits.
- A duty roster is a set of settings on a person-assigned assignment type, owned by Calendar, never a separate entity ([#1723](https://github.com/waffleflopper/trooptotask/issues/1723)). Counts are derived from assignments and statuses by `src/features/calendar/roster`, which owns the count engine, never stored for an open DA 6 form.
- Failures are captured first-party by `src/features/error-reporting`, not by a vendor SDK.
- A migration or cutover is finished only when every consumer moves and the replaced code, wrappers, aliases and configuration are deleted. Compatibility facades and partial migrations are not completion.

## Modules and delivery

Each product owner lives under `src/features/<owner>/` and exposes up to three public seams: portable `contracts.ts` for plain data shapes, validation and pure rules; browser-safe `index.ts`; and server `index.server.ts` or other `*.server.ts` files. A route page view gets its own public file so a store import does not load a screen. No raw provider client, universal request context or arbitrary query interface leaves the owner.

Cross-owner dependencies are declared in `scripts/module-boundaries.json`. Treat a change to it as a policy change. `npm run governance:check` enforces the boundaries; its permission-lane check covers only the features in `FEATURE_PERMISSION_FAMILIES`. Fix a violation instead of adding an exception or a manifest declaration. The one allowlist, `GROUP_SCOPE_REVIEWED_MIGRATIONS`, takes only a migration a human reviewed as storage-only.

`src/routes/**` composes delivery. `src/hooks.server.ts` admits the request; loads and `+server.ts` handlers check the actor and the requested Organization and resource, then call the owner operation directly. Routes never call their own JSON endpoints over HTTP.

## Not precedent

- Provider access from business logic instead of an owner's port.
- A feature permission borrowing another feature's lane.
- Treating Settings presets (`Viewer`, `Operator`, `Editor`) as persisted roles.

## Performance

Keep common workflows responsive as an Organization's data grows. Inspect the actual loading path before optimizing: avoid serial waits for independent requests, repeated queries per row, unnecessary payloads and repeated full-list calculations. A linear pass over a bounded collection can be the simplest efficient implementation.

Use optimistic updates when failure can be rolled back clearly. Keep server authorization authoritative. Keep optional data from blocking useful content, and give clear pending, success and failure feedback.

Feature server loads use request-local Organization admission and member context instead of `parent()`. Calling `parent()` can rerun unchanged ancestor loads during navigation.

Reuse the existing data and state mechanisms. Add caching, background work or another abstraction only for an observed need, with explicit invalidation and failure behavior. See the [regression budgets](DEFINITION_OF_DONE.md#regression-budgets).
