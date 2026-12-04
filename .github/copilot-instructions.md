# Copilot instructions

## Review guardrails

- Organization and Group are the current v1 terms. Do not present v2 Account, Unit or Element terminology as if it already describes v1.
- Keep current Supabase Auth, membership, identifiers, authorization, SQL/RLS and tenant guarantees authoritative.

## Review guidelines

Lint and governance already fail the mechanical rules. Flag these, which need judgment:

- A state write or navigation after an `await` that does not check the user is still on the same Organization, dialog or request.
- An attribution column (completed by, archived by, saved by) that a client can set, or a SQL test that proves one as a superuser instead of an ordinary signed-in role.
- A region with no skeleton while it loads, layout shift when data arrives, or a failed source that breaks the page instead of showing its load error.
- A layout that breaks below 1024 px or at 390 px.
- A route or feature that restyles a shared component under `src/lib/components/patterns` instead of extending it.
- An audit or persistence write that is not awaited.
- A new or rewritten test that still passes when the component renders nothing, or that pins copy, mounted-row counts or the real clock.
- A threshold or color computed from a value the UI shows rounded.
- A URL-opened drawer or dialog that stays open after Back.
