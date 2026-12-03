# Authorization and provider boundaries

These are the security rules a change must not break. TypeScript policy decides what the app offers. RLS, SQL helpers and Storage policies still enforce every rule on their own, and a TypeScript decision never replaces them. The SQL contracts in `supabase/tests/` pin the database rules.

## Authentication boundary

### Request admission

- [`src/hooks.server.ts`](../../src/hooks.server.ts) composes [Identity](../../src/features/identity/index.server.ts) and [Organization admission](../../src/features/organization/admission.server.ts).
- `locals.actor.userId` is the only actor key. A form field, route parameter, cookie, browser store or client-sent role or capability flag grants nothing.
- The requested Organization comes from the route. Shared mutable "active Organization" state never selects it.

### Sensitive-action step-up

- Identity's [sensitive-action authorizer](../../src/features/identity/sensitiveActionAuthorizer.server.ts) guards Organization governance, high-privilege membership changes and platform Access Request administration.
- Step-up grants no permission. The person repeats the action, and the retry is authorized again.

### Passwords, email changes and Account Setup

- Provider responses, including errors, are never rollback evidence. An unknown outcome discards the password draft and offers status-only reconciliation. Replay never repeats a mutation.
- Invite finalization requires a stored completed password attempt and fresh assurance before any membership or cookie effect.

### Email links and pending flows

- The `/auth/confirm` token is never logged.
- Public recovery returns the same response for an unknown address and a delivery failure.

### Browser boundary

No load returns `locals.session`. The browser has no provider client, so the CSP allows no provider origin.

## Authorization model

- A Personnel record is not a user account or a membership.
- Organization setup and the empty states of the Calendar pickers, Calendar settings and the Training types page offer starter types to people who may configure them. No ownership or quantity cap applies to creating Organizations.
- Owner and admin are fixed Organization-wide governance roles. Owners and admins read the audit log, in app policy and in the `audit_logs` read policy together; platform operators keep their read. Member customization never creates a partial admin.
- Platform Administration follows [ADR 0011](adrs/0011-platform-administration-boundary.md).
- [`serverPolicy.server.ts`](../../src/lib/access/serverPolicy.server.ts) decides actions. UI visibility is advisory. Page actions, JSON endpoints and every other delivery path reach the same policy.

### Feature lanes

No lane borrows another. A feature that needs roster data reads it through a Personnel-owned server port that checks the caller's own lane before a privileged, Organization- and Group-scoped read. A Rating Scheme-only member can use Evals without Personnel access. Dashboard shows Training readiness only with Training `view`.

An Organization feature switch ([`featureSwitches.ts`](../../src/lib/access/featureSwitches.ts)) turns a feature off for every role.

- SQL denies a switched-off lane through `member_access_has_capability`. A path without a lane checks `organization_feature_enabled`.
- Fresh request authorization denies a switched lane before its page or API operation loads data. Pages render the feature-off state, refresh the shell, and remove the feature from navigation. APIs return 403 with the same feature-off message.
- Onboarding references contain only Training type IDs and names. While Training is off, every packet response presents Training steps as manual checkboxes. Stored hand completion remains visible after re-enabling Training, alongside completion derived from Training records.
- Organization JSON and Excel exports omit disabled feature sections and list the omissions in notes. They omit award acknowledgement values while Losses and awards is off. A per-Person workbook omits its Training sheet and includes the same note while Training is off.
- Exception: the owner-only retained-file Storage policy that Organization deletion uses still reads Training certificates and roster scans, so deletion leaves no orphaned files. The owner can turn the feature back on anyway.

### Group scope

- SQL resolves Group coverage in `read_request_member_access`. TypeScript never expands coverage. Browser contracts use plain advisory facts, and privileged roster reads filter by the covered ids.
- Only Organization-wide readers use Group pins, and only top-level Groups can be pinned. Moving a pinned Group under a parent removes its pins.
- Calendar Group targets must be same-Organization Groups inside the caller's scope ([`20260918000100_enforce_calendar_assignment_group_scope.sql`](../../supabase/migrations/20260918000100_enforce_calendar_assignment_group_scope.sql)).
- The Events & Taskings switch hides every Event and Tasking route.
- Organization exports read Tasking Activity through `read_calendar_tasking_activity` with the signed-in session.
- Membership and invitation scopes reject Groups from another Organization.

### Sensitive Personnel artifacts and files

- A Personnel import row whose DoD ID belongs to a holder the importer cannot see stops before any Person write and directs the importer to ask an Organization admin to move the Soldier into their Group.
- File downloads go through app routes that mint short-lived signed URLs.
- Every new upload first registers its exact key through `register_organization_file_upload`.

## Database enforcement

- Direct table writes need the same authority as the app operation ([`20261012000600_feature_direct_write_authority.sql`](../../supabase/migrations/20261012000600_feature_direct_write_authority.sql)).
- The deletion request submission route loads the target with the requester's scope and policy and takes Organization and requester from the admitted actor.
- Records the account owns, such as its notifications, its deletion requests and invitations to its email, stay readable during suspension.

## Service-role use

- Service-role clients serve one named purpose each and run only after authorization. They never make tenant operations generally privileged.
- Bind service-role ports in a Delivery adapter under `src/lib/server/adapters/`.
- Cron routes check `CLEANUP_SECRET` or `CRON_SECRET` before opening an admin client.

## Data retention

[Scheduled Maintenance](../../src/features/scheduled-maintenance/index.server.ts) retention keeps earlier families committed if a later family fails.
