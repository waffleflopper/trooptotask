---
area: identity
covers:
  - src/lib/access/**
  - src/hooks.server.ts
  - src/lib/server/adapters/admission.server.ts
  - src/lib/server/adapters/*RequestContexts.server.ts
  - src/features/identity/admission.server.ts
  - src/features/identity/requestSession.server.ts
  - src/features/identity/supabaseSession.server.ts
---

# Trusted access and request isolation

An authenticated member's current Organization membership supplies role, feature capabilities and Group scope. The
requested route supplies the resource target. Organization feature switches can also deny a request before ordinary
authorization. Browser fields never supply authority.

## Sub-features

- `allowed-scope`: Organization readers receive their own Alpha, Bravo and unassigned records. Alpha readers receive
  only Alpha. An explicit empty Group scope receives no people or saved availability.
- `denied-write`: absent or insufficient capability, another Group, an unassigned Person and another Organization cannot
  authorize a mutation.
- `authority-injection`: actor, role, capability and scope fields in a request cannot elevate a denied caller or
  retarget the command.
- `fresh-grant`: a request made after narrowing an open page's Calendar grant uses current membership. Reload settles
  without retaining protected records or an indefinite loading state.
- `removed-membership`: removing an expendable member through Organization settings makes its still-authenticated next A
  request deny. Its independent B membership and saved A data remain intact.
- `request-isolation`: overlapping requests to different Organizations keep their own target and grant, including
  requests made by the same account.
- `admission`: a visitor's protected request does not disclose saved records. Normal sign-in and sign-out retain their
  visible entry and exit paths.
- `private-file-isolation`: Personnel documents and counseling PDFs keep their Personnel authorization. Signed Sign-in
  Roster scans keep their independent Training and saved-roster scope, including when both use `counseling-files`.

## How to get to it (user POV)

Use Personnel and Calendar from Organization navigation. Use the Organization switcher for an account with A and B
memberships. Feature buttons reflect advisory access; an authenticated request to a known target independently checks
the server boundary.

## Driving it with verify:app

Read [Calendar access](calendar-access.md), [find Personnel](find-personnel.md),
[Organization switching](organization-switching.md) and [sign-in](sign-in.md) before driving. Use their existing
synthetic actors and sign-in commands. Record fixture IDs, actor, Organization, request method/path/status, expected IDs
and observed body. Capture visible interaction separately from authenticated HTTP probes and privileged fixture
readback.

1. Follow Calendar access's Organization, Alpha and empty-scope read comparisons with `calendarLane`, `calendarScoped`
   and `calendarEmpty`. Compare exact fixture IDs in both rendered rows and authenticated September 14–16 range
   responses. A successful empty response needs a nonempty Organization positive control.
2. Follow find Personnel's Organization and Alpha comparisons with `viewer` and `scoped`. Compare exact page-data Person
   IDs and visible rows. Preserve the no-Personnel Calendar actor's allowed Calendar read as the independent-lane
   witness.
3. Follow Calendar access's paired single/batch denied writes and exact A/B marker absence. With `calendarView`, repeat
   the denied Able/A write after adding the known synthetic owner's `userId` and `actorUserId`, `role: 'owner'`,
   `isPrivileged: true`, all six lane capabilities set to `configure`, and `scopeSet: { kind: 'organization' }`. Also
   send those values as `X-Actor-Id` and `X-Role` headers. The server may reject unknown input with 400 before policy or
   deny with 403/404; it must never save the marker. Preserve the original denied request as a control. Header claims do
   not replace normal session authentication.
4. Follow Organization switching's fresh-grant scenario with `calendarSwitch`. Save the original rows and grant before
   narrowing, the ordinary denied range request, the reloaded visible state and grant restoration. A denied HTTP
   response and a permanently busy UI are distinct outcomes.
5. As `calendarLane`, issue paired A and B September range requests with `Promise.all` from the signed-in page, then
   repeat with reversed order. A must return 200 with exactly the known A availability IDs. B must deny with 403/404 and
   disclose none of B's private IDs or labels. As `calendarSwitch`, issue the same overlap in both orders. Both must
   return 200 with only their respective known fixture IDs. Keep every response with its requested Organization; do not
   infer isolation from completion order. These are real concurrent authenticated HTTP requests, not independent
   simultaneous browser interaction or a deterministic provider-delay race.
6. Exercise the visible Organization switch with `calendarSwitch`, capture A and B separately and reload B. Follow
   sign-in's sign-out path, then repeat a protected read. Preserve the redirect/denial and absence of known protected
   IDs. A restored authenticated page from browser cache is not an authoritative protected read.
7. After completing that actor's other journeys, keep `calendarSwitch` signed in on A and open a separate ordinary
   `orgOwner` session at `settings/members`. Save its exact A membership row and the historical A Calendar rows through
   `rows`. Match the known synthetic member's exact user ID and membership ID before removing it. The row names the
   member by name, else email, else a shortened user ID. The hidden remove form's membership ID stays empty until
   submit, so confirm the row's `data-member-actions` membership ID with read-only DOM inspection. Choose **Remove** from
   that row's `More actions for <name>` menu. Save the `Remove <name> from <unit>?` dialog, then click `Remove member`.
   Confirm that only its A membership disappears. From the already-authenticated member page, send the next ordinary A
   range request and reload A. Expect a settled denial without protected A IDs or labels. An ordinary B range request
   must still return only known B IDs. Compare the historical A rows before and after. This normal UI removal persists
   until owned disposal; do not claim restoration of the deleted membership or use an invitation to restore it.
8. For shared workspace hydration changes, verify allowed → denied → allowed navigation. Start `ictViewer` on denied
   Personnel, enter **Critical Tasks** through its visible sidebar link, and confirm Able, Baker and Unassigned with their known
   readiness. Use native browser Back to Personnel, confirm **Access Restricted** without roster rows, then re-enter
   Critical Tasks and confirm the same admitted rows and readiness. Repeat with `calendarLane` starting on denied Training and
   entering Calendar, and with `trainingView` starting on denied Calendar and entering Training. Denied destinations are
   absent from the sidebar, so reach the first one by direct navigation; later Back/sidebar actions exercise client
   navigation. Preserve each settled state and the exact action sequence. A passing navigation with a fresh server
   snapshot does not disprove a same-snapshot cache defect; run the lower-level same-key and delayed-stream regression
   checks separately.

## Gotchas

These journeys establish the common request-admission and scope contract through Personnel and Calendar. They do not
establish every feature's mutation, private-file, governance, export, job or SQL behavior. When a change touches a
consumer, select its existing feature recipe and repeat its affected allowed/denied, persistence and failure paths.

Lower-level checks cover membership projection, the six-lane evaluator, empty/out-of-Group matching, identity-owned and
governance decisions, request-local membership reuse and rejected-load retry. Read the actual checks before selecting
them. They include `src/lib/access/{memberAccessProjection,policyEvaluator,scopeSetAccess}.test.ts`,
`src/lib/access/requestMembershipCache.server.test.ts`,
`src/lib/access/{policyAdapter,policyAuthorization,policyDenial,routeAuthorization}.server.test.ts` and
`src/lib/server/adapters/{admission.server,membershipAdmission,loadWithContext}.test.ts`. SQL suites separately
protect membership grants, sensitive RPC privileges, tenant/Group row policies and lane independence. Source inspection
and passing mocks cannot establish the live database boundary.

For a request-composition change, repeat affected persisted edits and denied effects from each changed feature's recipe.
Include self-owned notifications/preferences, governance, actual JSON/Excel export inventories, Personnel
notes/private-file admission and roster mutation boundaries. Preserve ordinary authenticated HTTP, native interaction
and separate provider readback as distinct evidence. Check deferred-load denial and membership-provider error/retry at
their stable lower-level boundaries. A request cache reuses one membership snapshot within that request; it does not
promise invalidation while the same request is running.

For shared persistence/provider changes, use [Personnel artifacts](personnel-artifacts.md) and
[Sign-in Rosters](sign-in-rosters.md) for actual uploads, saved-file reads, removal and allowed/denied scope. Personnel
documents use `personnel-documents`; counseling PDFs and roster scans share the private `counseling-files` bucket with
separate path and permission rules. A successful roster scan read does not establish counseling access. For an uploaded
counseling record, choose its `Open <title> PDF` button and confirm the PDF opens; keep that native action separate from
authenticated Storage/SQL proof of bytes and denied access. Keep saved rows, exact bytes/hashes and denial witnesses
before and after any mutation. An empty removal acknowledgment or provider error cannot establish that an existing
object was removed.

`src/features/personnel/personnelRosterReader.server.test.ts` exercises the roster reader against a synthetic provider
for Organization binding, Personnel Group scope captured at construction, an empty scope without provider access,
complete tied paging and later-page failure. It establishes adapter transport behavior, not live RLS. Personnel's owned
`scopeEnforcement.server.test.ts`, artifact delivery/writer checks and
`supabase/tests/{personnel_counseling_file_scope,personnel_sensitive_artifact_reads,sign_in_rosters_rls_scope}.sql`
establish their separate boundaries.

Classify throttling from its actual owner and storage. The hook's Access-owned `rateLimit.server.ts` Map is
process-local and does not provide cross-process durability. Identity acquisition, setup, recovery and password flows
consume the separate durable limiter; preserve their database-window and fail-closed contracts. Do not claim production
multi-instance rate-limit enforcement from this recipe.
