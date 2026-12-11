# AGENTS.md

TroopToTask is a military unit management SaaS for personnel tracking, calendar/availability, training records, daily assignments, onboarding workflows, and unit management.

Check every change with `npm run gate` and `npm run build`. `eslint-suppressions.json` records `@shadcn/lint` violations that predate the rule and only shrinks: fix new violations instead of adding entries, and after fixing old ones run `npx eslint . --prune-suppressions`. Read [design rules](docs/design-rules.md) when a `shadcn/*` lint error points you there. Database changes, changed user journeys and PR evidence follow the [Definition of Done](docs/architecture/DEFINITION_OF_DONE.md).

Never reset, migrate, delete tables from, delete entries in, or otherwise touch the remote production database. Do not reset or delete tables from the local development database without Robert's explicit permission.

- Publication, merge, tracker writes and asking Robert: [Operating rules](docs/agents/operating-rules.md) and [Issue tracker](docs/agents/issue-tracker.md).
- Driving the real app: [verify-trooptotask](.agents/skills/verify-trooptotask/SKILL.md) and `npm run verify:app -- --help`. Use its native browser controls, not an integrated browser, unless Robert asks. Update affected feature recipes alongside behavior changes.
