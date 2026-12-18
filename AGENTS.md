# AGENTS.md

TroopToTask is a military unit management SaaS for personnel tracking, calendar/availability, training records, daily assignments, onboarding workflows, and unit management.

Check every change with `npm run gate` and `npm run build`. Fix every `@shadcn/lint` error. Never suppress one. Read [design rules](docs/design-rules.md) when a `shadcn/*` lint error points you there. Database changes, changed user journeys and PR evidence follow the [Definition of Done](docs/architecture/DEFINITION_OF_DONE.md).

Never reset, migrate, delete tables from, delete entries in, or otherwise touch the remote production database. Do not reset or delete tables from the local development database without Robert's explicit permission.

- Publication, merge, tracker writes and asking Robert: [Operating rules](docs/agents/operating-rules.md) and [Issue tracker](docs/agents/issue-tracker.md).
- Feedback while editing: `npm run --silent agent:check -- <changed paths>` after an edit and `npm run --silent agent:check -- --handoff` before handoff. Fix every FAIL line and read every ADVISORY one, including copied code. It does not replace `npm run gate` and `npm run build`. In Claude Code and Codex, [hooks](scripts/agent-hook.mjs) run it after each edit and before you finish. Codex runs them once someone trusts them with `/hooks` in the main checkout. `git config trooptotask.agentHooks false` turns them off.
- Driving the real app: `npm run --silent verify:app -- plan` lists the journeys your change affects. Drive them with [verify-trooptotask](.agents/skills/verify-trooptotask/SKILL.md). Use its native browser controls, not an integrated browser, unless Robert asks. Update affected feature recipes alongside behavior changes.
