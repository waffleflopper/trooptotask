---
area: identity
covers:
  - src/routes/auth/**
  - src/routes/account/**
  - src/routes/suspended/**
  - src/routes/api/auth/**
  - src/routes/api/access-requests/**
  - src/routes/api/cleanup-account-setup-links/**
  - src/routes/org/[orgId]/account/security/**
  - src/routes/org/[orgId]/account/+layout.svelte
  - src/routes/org/[orgId]/account/+page.server.ts
  - src/hooks.server.ts
  - src/features/identity/SecurityPage.svelte
  - src/features/identity/Passkey*.svelte
  - src/features/identity/passkey*.ts
  - src/routes/api/account/passkeys/**
  - src/features/identity/accountSecurity*.ts
  - src/features/identity/mfa*.ts
  - src/features/identity/passwordRecoveryRequest.server.ts
  - src/features/identity/updatePassword.server.ts
  - src/features/identity/accountSetup*.ts
  - src/features/identity/confirmAuthLink.server.ts
  - src/features/identity/authConfirm.server.ts
  - src/features/identity/accountSuspension.server.ts
  - src/features/identity/sessionAssurance.server.ts
  - src/features/identity/sensitiveActionAuthorizer.server.ts
  - src/features/identity/sensitiveActionStepUp.ts
  - src/features/identity/accessRequestRateLimit.server.ts
fallback:
  - src/features/identity/**
---

# Identity recovery, two-factor and account security

A member completes a second-factor challenge, recovers a forgotten password, activates an invited account, changes their
password and authenticator from Sign-in & security, and a visitor requests access. A suspended account sees only the
suspension screen.

## Sub-features

- `mfa-challenge`: an account with a verified authenticator signs in and lands on Two-Factor Authentication with focus
  already in the code field. The sixth digit, typed or pasted, submits. A wrong code is rejected in place and the next
  digit starts a fresh code; the current code is admitted to the `next` path. Its `Sign out` link leaves the pending
  session. Codes are limited per account.
- `password-recovery`: Forgot Password accepts any well-formed address with the same confirmation; the browser blocks a
  malformed one. A recovery link opens the passive `/auth/confirm` review page; continuing sets a new password on Reset
  Password, and the new password signs in.
- `invite-activation`: an invite link continues to Accept Invite, which sets the first password. Renew Invite validates
  and accepts a setup-link request.
- `account-setup`: Account Setup without a valid setup link shows its unavailable state and recovery links. A valid
  setup link opens Choose your password, and completion activates the User Account and signs in. A used link shows
  Account setup complete. Expired, replaced, failed and unapproved links show their unavailable messages. A link whose
  access was withdrawn (a revoked or blocked invitation, or a platform rescind) shows the withdrawn message, and a
  claimed link offers Check setup status.
- `request-access`: Sign Up redirects to Request Access. Submit stays disabled until a referral source is selected;
  browser validation enforces the required name and email fields. A submission stores one pending Access Request.
- `account-security`: a signed-in member requests an email change and sees it pending, is rejected for an incorrect
  current password with the draft kept, changes their password, and sets up a TOTP authenticator on the full-page two-factor
  setup (`/auth/mfa-setup`) then removes it. Without a verified factor the account menu offers Turn on two-factor, which
  follows each change without a reload. Its inline authenticator challenge for a session lacking the second factor has
  no normal-use route (step 8).
- `passkeys`: with passkeys turned on, Sign-in & security adds, renames and removes passkeys, and Sign In offers
  Sign in with a passkey. Adding and removing ask for the current password, or an authenticator code with two-factor on.
  Adding one emails the member, and a mail failure does not stop the add.
  A verified authenticator is still asked for its code after a passkey sign-in. Closing the prompt is not an error.
  A password reset from a recovery link removes every passkey and signs out other devices. Suspended accounts and
  recovery or invite sessions are refused. With the switch off, neither control renders (step 15).
- `platform-two-factor-reset`: a platform operator opens a member's person page and runs `Reset two-factor` after a
  confirmation. The member's sessions end, their factor is removed, they are emailed and the reset is audited. The member
  then signs in with the password alone and finds Turn on two-factor in the account menu. Only an operator may run it
  (step 14).
- `suspended`: a suspended account reaches only Account Suspended, with Sign out.
- `logout-page`: a GET of `/auth/logout` returns to `/`. Its page renders only after a sign-out POST. Signing out in a
  second tab that has no remaining session shows `Signed out on this browser.` with a Sign in link (step 10). The failed
  sign-out state (`Try signing out again.`, 503) has no normal-use route.
- `web-boundary`: the CSP allows no provider origin and blocks no app request; page data carries no session tokens;
  sign-in is limited per account and address across instances, a flood of refusals is audited once, and encoded paths
  share their request limits (step 12).
- `link-errors`: an incomplete or used confirmation link shows Link unavailable; Reset Password and Accept Invite
  without their flow show their unavailable states.

## Signed-out deep links

A signed-out page visit redirects to `/auth/login?next=<path and query>`, and sign-in, including a failed attempt first
and two-factor, returns there. A fragment stays in the address bar across the redirect and the sign-in form adds it. A form
action, `__data.json` request, `/api/` path or non-HTML fetch goes to plain `/auth/login`. Prove a real visit with
`tool new_page` and an `isolatedContext` name, then the visible form. The `password` helper fills identity roles only.

## How to get to it (user POV)

From Sign In, follow Forgot password, Request access or Request a fresh setup link. Recovery and invite emails open
`/auth/confirm`, which waits for an explicit Continue button. A signed-in member chooses their name at the foot of the
Organization sidebar (`NAME, account menu`) and Account in its menu (`/org/ORG/account/profile`), then Sign-in &
security for email, password and two-factor authentication. Inside an Organization the account nav lists Profile,
Sign-in & security, Notifications and Feedback. Old `/account`, `/account/profile` and `/account/security` addresses redirect to the same
section of the member's first Organization, keeping the query string. An account with no Organization stays on
`/account`: `Your account` on `/dashboard` opens `/account/profile` outside any Organization shell, with only Profile
and Sign-in & security in its navigation, and two-factor `Turn on` there returns to `/account/security`.
`/account/notifications` and `/account/feedback` redirect it to `/account/profile`. On a phone the `/account` header
stays pinned while the page scrolls, and `main` keeps the bottom inset. Turn on in the two-factor row opens
Two-factor setup at `/auth/mfa-setup`, which returns to Sign-in & security. An account with a verified authenticator sees
Two-Factor Authentication after the password step.

## Helper controls

Identity verification uses the [identity recovery and security recipe](identity-recovery-security.md) and its dedicated
`identityMfa`, `identityRecovery`, `identitySecurity` and `identitySuspended` actors. The disposable provider enables
Supabase TOTP for these journeys; seeding gives `identityMfa` a verified factor and `identitySuspended` a
`user_suspensions` row. `mfa-code PAGE ROLE LABEL [N]` fills the named textbox with the role's current TOTP code (labels
match whatever their rendered case, since Auth Shell labels are styled upper case); the factor secret stays inside the
owned provider control. `password PAGE ROLE current|next LABEL [N]` fills the current or a privately generated
replacement password, and `password-commit ROLE` adopts the replacement for later `actor` sign-ins after a visible save.
`auth-link PAGE recovery ROLE` or `auth-link PAGE invite` navigates the owned page to the app's `/auth/confirm` link
from the provider admin API and prints a token-redacted snapshot; it proves link handling, not email delivery.
`access-request EMAIL` reads stored Access Requests and their Account Setup Links for one `@example.test` address.
`seed account-setup` stores one synthetic Access Request and setup link per page state, keeping raw tokens in private
worker state. `setup-link PAGE CLASS` navigates the owned page to that class's `/auth/setup-account` link and prints a
token-redacted snapshot. `fixture` lists the identity actors' addresses under `identityEmails`. The `network` control's
`auth/mfa/enroll` family holds or fails two-factor setup's enroll request, `auth/mfa/enroll/verify` and
`auth/mfa/enroll/cancel` hold or fail its verify and cancel requests, and its `access-requests` family fails Request
Access's submission at the server (`arm-fail`) or the transport (`arm-reject`).

The disposable provider also runs its local Mailpit capture, so the provider's own email-change mail succeeds without
leaving the worker. Run `python3 -m unittest scripts.verification.test_environment` for these boundaries.

The [identity recipe](identity-recovery-security.md) owns the identity faults: `password-update` (`PUT /auth/v1/user`
with a `password` field, before commit), `password-reconcile` (the `password_change_attempt` RPC with `p_action`
`reconcile`), `password-revocation` (`POST /auth/v1/logout?scope=others`), `password-passkeys`
(`GET /auth/v1/passkeys`, answered 500), `setup-password`
(`POST /auth/v1/admin/users`), `setup-reconcile` (`rpc/reconcile_account_setup_claim`) and `setup-finalize` /
`setup-finalize-lost-ack` (`rpc/complete_account_setup_recovery`).

`session-age IDENTITY_ROLE HOURS` (1–48) moves only that synthetic account's provider session starts back so the real
24-hour check runs, and read-only `session-count IDENTITY_ROLE` reports how many provider sessions it holds.
`admission-probe ROLE OTHER_ROLE` signs ROLE in through the provider privately, sends the owned app its genuine session
cookie as a control plus malformed, bad-signature, subject-swapped and `alg: none` variants on legacy
`/account/security` and `/api/auth/mfa/status`, prints statuses and the forged tokens with the genuine signature
withheld, and revokes only that probe session.

`access-request EMAIL` also returns `reviewed_by`, the invitation bridge rows with each linked invitation's `status`,
`approval_basis` and `setup_grant_live`, which reports whether the derived invitation or platform grant can still mint
and admit setup credentials.

`network arm-error` does not accept `account-page/profile/save`. To make one Profile save throw, run this with
`tool evaluate_script` after the last navigation. Drop the final semicolon first, because `evaluate_script` wraps the function in parentheses. It answers the next `POST .../account/profile` with the result
SvelteKit sends for an action that threw, then removes itself:

```js
() => {
	const real = window.fetch;
	window.fetch = (input, init) => {
		if (init?.method === 'POST' && new URL(String(input), location.href).pathname.endsWith('/account/profile')) {
			window.fetch = real;
			const body = '{"type":"error","error":{"message":"Internal Error"}}';
			return Promise.resolve(new Response(body, { status: 500, headers: { 'Content-Type': 'application/json' } }));
		}
		return real(input, init);
	};
};
```

## Driving it with verify:app

Preconditions: doctor passes on the owned worker. `$V fixture` lists the dedicated Organization A members, with their
synthetic addresses under `identityEmails`: `identityMfa` (verified TOTP factor from seeding), `identityRecovery`,
`identitySecurity` and `identitySuspended` (a `user_suspensions` row). These accounts exist only for this recipe because
their credentials, factors or suspension change; never reuse them for another feature's journey. Use
`$V actor --form ROLE dashboard` for their sign-in, because this recipe verifies the form, its challenge and the
limiter, and a fresh `tool new_page` context for public pages.

The private-credential controls fill visible fields without printing values:

- `$V mfa-code PAGE ROLE LABEL [OCCURRENCE]` fills the role's current six-digit code from its newest TOTP factor into
  the named textbox.
- `$V password PAGE ROLE current|next LABEL [OCCURRENCE]` fills the role's current password, or one generated
  replacement kept in private worker state. `$V password-commit ROLE` adopts the replacement after the visible save
  succeeds. The daemon's `login` command keeps the launch credentials, so use `actor` for these roles.
- `$V auth-link PAGE recovery ROLE` (or `auth-link PAGE invite` for a new synthetic address) navigates the named owned
  page to the app's `/auth/confirm` URL and prints a snapshot with the token redacted. Do not `take_snapshot` or
  `list_pages` while that page is still on `/auth/confirm`, including after a failed Continue; native screenshots carry
  no URL. Redact any snapshot that captured it before packaging.
- `$V access-request EMAIL` reads stored Access Requests for one lowercase `@example.test` address, with their Account
  Setup Links (no token hashes).
- `$V seed account-setup` stores one approved synthetic Access Request and Account Setup Link per class: `valid`,
  `claimed`, `expired`, `replaced`, `failed`, and `not-approved` (its request is still pending). It prints each class's
  address and link state.
- `$V mail-link PAGE EMAIL setup|auth|invitation [N]` opens a link the owned app actually sent (setup email from an
  approval or Organization invite, or the invitation email's `/auth/renew-invite` recovery link) with a token-redacted
  snapshot. Use it for renew-invite results and setup completion, and `$V mail state` to see what was sent. Controls are
  in [Organization invitations](organization-invitations.md).
- `$V setup-link PAGE CLASS` navigates the named owned page to the class's `/auth/setup-account?token=` link and prints
  a snapshot with the token redacted. It proves link handling, not approval-email delivery. Valid and claimed links
  redirect to the bare `/auth/setup-account`. The other classes stay on the token URL, so use the printed snapshot and
  native screenshots until the page navigates away.

1. **Two-factor challenge.** Run `$V actor --form identityMfa dashboard`; the helper stops on `/auth/mfa-verify` with
   `Enter your code` and the eyebrow `Two-factor · ADDRESS`. Focus is already in Verification Code
   (`document.activeElement.id` is `mfa-code`), and a reload keeps it there. Capture the page. Type a wrong code with
   native `type_text` and press nothing: the sixth digit sends `POST /api/auth/mfa/verify` (401), the cells turn red
   under `That code didn't match. Try the next one.`, the `Code rejected` step turns amber, and focus returns with the
   code selected. Type one digit: it replaces the code and clears the error. Paste a wrong code (`evaluate_script`
   `navigator.clipboard.writeText`, then `press_key` `Control+V`): it submits without Verify. Run
   `$V mfa-code PAGE identityMfa "Verification Code"` and press nothing: the filled code submits and the page lands on
   the `next` path (`/dashboard?show=all`). In a second `actor --form identityMfa dashboard` context, choose the
   `Sign out` link instead: require the public page, and navigating to `/dashboard` must return to sign-in rather than
   the challenge.
   - Code limit. Codes for a verified factor are limited to 10 per account in 15 minutes, whatever the address. In
     another `actor --form identityMfa dashboard` context, type wrong codes with `type_text` (each sixth digit submits).
     The 11th submission in the window must show the alert
     `Too many authenticator codes. Please wait before trying again.` and stay on the challenge; a response with status
     429 and `Retry-After` appears in `list_network_requests`. Then `mfa-code` with the current code is refused with the
     same message. The limit is stored in the provider, so it also blocks this actor's next sign-in until the window
     passes: run it last for `identityMfa`, or restart the worker. Turning two-factor off on Sign-in & security shares
     the same per-account budget.
2. **Forgot password request.** In a public context open Sign In → Forgot password. Submit `not-an-email`: the native
   email check blocks it, so the server's `Enter a valid email address` is not reachable from this form. Submit
   `identityRecovery`'s address (`identityEmails` in `$V fixture`) and then an unknown `nobody-RUN@example.test`: each
   shows `Check your email` with `If an account exists for` and the entered address. The visible confirmation must not
   reveal whether the account exists. `$V mail state` shows whether an `auth` message was produced for each address, and
   `$V mail fail auth` exercises a delivery failure. After the mail checks, reach three valid submissions from this
   worker's IP within an hour, then submit once more: require 429 with
   `Too many password recovery requests. Please wait before trying again.` A fresh public context or different email
   does not clear the IP budget; run this limiter case after the other recovery-mail checks.
3. **Recovery link and new password.** In a fresh public context run `$V auth-link PAGE recovery identityRecovery`. Its
   redacted snapshot shows `Confirm your password reset` and `Continue to Password Reset`; capture a native screenshot.
   Click Continue with the printed UID. Require `/auth/reset-password` with New Password and Confirm New Password. Fill
   mismatched values first (one field via `password ... next`, the other by native `fill`): Update Password must stay
   disabled; record whether any message explains the mismatch. Then fill both with
   `$V password PAGE identityRecovery next "New Password"` and `... "Confirm New Password"`, submit and require the
   `Password updated` panel. It shows for about 3 seconds before the page navigates to `/dashboard`, so capture it with
   a snapshot taken right after the press. Run `$V password-commit identityRecovery`, sign out, and prove persistence
   with `$V actor --form identityRecovery dashboard`. Re-running the same link is impossible because the token was
   consumed; a second `auth-link` produces a new link. For an account with a verified authenticator (`identitySecurity`
   after step 8), Continue first shows `Verify your authenticator` with focus already in Authenticator Code;
   `mfa-code PAGE identitySecurity "Authenticator Code"` submits on the sixth digit and moves focus to New Password.
4. **Invite activation and renewal.** In a fresh public context run `$V auth-link PAGE invite`; continue with
   `Continue to Invite Setup` and require Accept Invite's Password and Confirm Password. Native `fill` may use a
   run-local synthetic password here because the new address has no fixture credentials; keep it out of notes. Submit
   and require `Account activated`, then the dashboard without any Organization membership for this helper-created
   invite. If activation remains unfinished after the password is set, `Finish account activation` offers
   `Finish activation`; a setup-required result also offers `Request an Account Setup Link`. If activation reports
   unavailable Organization invitations, the success screen stays open, explains that they granted no membership and
   offers `Continue to dashboard` instead of navigating automatically. Separately open Request a fresh setup link
   (`/auth/renew-invite`): submit an empty and malformed email for validation, then a synthetic
   address, and capture `Check your email`. The reply is the same for an address whose invitation grant was withdrawn,
   but `$V mail state` then shows no new `account-setup` message.
5. **Account setup.** Open `/auth/setup-account` without a link and capture `Setup link unavailable` with its recovery
   links. Run `$V seed account-setup`. In a fresh public context run `$V setup-link PAGE valid`: require
   `Choose your password` for the class's address, with Email Address disabled. Fill a short Password by native `fill`
   and capture the requirement list. Fill a different Confirm Password and require `Passwords do not match` with Set Up
   Account disabled. Press Check setup status and require `This setup link is ready. You can choose a password now.`
   with the form kept. A plain approval reads `Reviewed Access` and keeps `Request access`; an invited email reads
   `Unit invitation` instead ([Organization invitations](organization-invitations.md) drives that one). Fill both fields
   with one run-local synthetic password (keep it out of notes) and submit with Set Up Account. Require `/dashboard`,
   which shows an account without membership `Waiting for an invitation` with `Create a Unit`. `$V access-request EMAIL` must show `setup_completed_at`,
   `setup_user_id` and the link's `used_at`. In a fresh public context run `setup-link PAGE valid` again and require
   `Account setup complete` with Sign in and Reset your password. Open each remaining class in a fresh public context
   and capture it. `expired` (`has expired`), `replaced` (`was replaced`), `failed` (`could not finish setup`) and
   `not-approved` (`access it was sent for was withdrawn`) show Setup link unavailable with Request a fresh setup link.
   The withdrawn copy also covers a link revoked by a platform rescind and an unclaimed link whose invitation grant
   died; [Organization invitations](organization-invitations.md#invitation-grant-liveness) drives those through real
   issuance. `claimed` shows `Check your setup status`. Check setup status leads to `Setup needs support` with a support
   request ID, and a reload keeps Setup needs support. Interrupted attempts use `$V fault arm NAME` before Set Up
   Account, with a fresh `seed account-setup` link each time. `setup-reconcile` shows Setup needs support with a support
   request ID; reopening the same link offers Check setup status, which finishes the committed setup as Account setup
   complete. `setup-finalize` shows Check your setup status, and Check setup status after `fault restore` shows Account
   setup complete. `setup-finalize-lost-ack` commits and shows Account setup complete with
   `This setup link has already been used`. `setup-password` fails the provider account write and shows the
   fresh-link-required message. Read `$V access-request EMAIL` after each for `setup_completed_at` and the link's
   `used_at`. Completion and Check setup status are `/auth/*` POSTs and count toward the shared limit.
   [Platform administration](platform-administration.md) owns approval and real setup-link issuance.
6. **Request access.** Open `/auth/sign-up` and require a redirect to `/auth/request-access`. Submit Request stays
   disabled until a source is selected. With First Name, Last Name and Email Address empty, open
   `How did you hear about us?` and choose a source with ArrowDown and Enter: Submit Request becomes enabled, but
   pressing it triggers browser validation without a submission. Fill First Name, Last Name, a unique
   `access-RUN@example.test` and Unit and role. Arm `$V network arm-fail PAGE access-requests` and submit: the endpoint's
   failure shows in an alert with every field kept. Restore, arm `network arm-reject PAGE access-requests` and submit:
   `Something went wrong. Please try again.` with the fields kept. Restore; `$V access-request EMAIL` returns no row.
   Submit again and require `Request submitted` with the name, email and submitted time (`24 Oct 2026 · 1432` form, from
   the browser clock), `The link works for 14 days`, Back to sign in, and the steps Submitted (done), Under review
   (current) and Setup link arrives. `$V access-request access-RUN@example.test` must return one `pending` row with the
   submitted name and reason. Submitting the same address again shows the app's retained duplicate behavior; record it
   and the row count.
7. **Account security email and password.** `$V actor --form identitySecurity dashboard`, open Organization A, choose
   the sidebar's name card (`NAME, account menu`), Account in its menu, and then Sign-in & security. Only one row opens at a
   time: Change opens it in place and Cancel restores the row with focus on its Change button.
   - Email. Choose Change email, fill New email with a unique `security-RUN@example.test` and Current password with a
     wrong value by native `fill`. Send confirmation must tie `Current password is incorrect` to Current password, keep
     the typed address and move focus there. Fill it with
     `$V password PAGE identitySecurity current "CURRENT PASSWORD" 1` and send again. The row closes with focus on
     Change and an amber
     `Pending: security-RUN@example.test. Follow the links sent to both inboxes to finish the switch.` note under the
     unchanged current address. Reload and require the same note. The confirmation link is not followed, so sign-ins
     keep the fixture address.
   - Email answered after a row switch. Change email again with a fresh `security-RUN-race@example.test` and the current
     password, run `$V network arm-hold PAGE account-page/security/updateEmail`, choose Send confirmation, then Change
     password while `network state` shows one held POST. Focus is in the password row's Current password.
     `network release`, then `network restore`: the amber `Pending: security-RUN-race@example.test. …` note replaces the
     earlier one, no `Email request not confirmed` alert appears, the password row stays open and focus stays in its
     Current password.
   - Password. Choose Cancel to close the password row the step above left open. The closed row reads
     `Use at least 12 characters with uppercase, lowercase, and a number. The limit is 72
bytes, and accented letters and emoji count as 2 to 4 each.` The setup, invite and
     reset forms show the same hint under their first password field. Choose Change password; focus lands on Current
     password. The checklist under the fields reads
     `12+ characters`, `Upper and lower`, `A number` and `Both match`, each marked Met or Needed as you type, and Update
     password stays disabled until all four pass and Current password is filled. Fill a short New password by native
     `fill` and capture the checklist. The limit is the 72 bytes bcrypt reads. Fill New password and Confirm new with
     `Aa1` and 70 `x` (73 characters): the first item reads `Needed: 72 characters or fewer` and Update password stays
     disabled. With `Aa1` and 35 `é` (38 characters, 73 bytes) it reads
     `Needed: 72 bytes or fewer (accents and emoji count as 2 to 4)`. With `Aa1` and 69 `x` (72 bytes) it reads
     `Met: 12+ characters` and Update password is enabled once Current password is filled. Cancel without saving.
     Choose Change password again, fill Current password with a wrong value, then New password and Confirm new with
     `$V password PAGE identitySecurity next "NEW PASSWORD" 1` and `... "CONFIRM NEW" 1`. Update password must tie the
     app's incorrect-password message to Current password, keep the new-password drafts and focus it. Replace it with
     `$V password PAGE identitySecurity current "CURRENT PASSWORD" 1`, submit and require
     `Your password is updated and other sessions have been signed out.` with focus on Change password again. Run
     `password-commit identitySecurity`, then `actor --form identitySecurity dashboard` in a new context and open
     Sign-in & security.
     Change password must open the three fields with Update password, and no
     `This attempt expired or belongs to another session` notice: a completed change from an earlier session is history,
     not a blocker. The completing session itself still shows the completed state with Change password again.
   - Interrupted updates. Each uses a fresh `next` password and `password-commit` only after a visible success; the
     durable limit allows 5 update requests per account per 15 minutes, counting restarts and checks. With a second
     `actor --form identitySecurity` context open, `$V fault arm password-revocation` before Update Password: require
     `Your password changed. Finish signing out other sessions to complete this update.` with Finish password update.
     The provider ends the other context's session on its own: `$V session-count identitySecurity` drops from 2 to 1 at
     the commit and the other context's next navigation lands on Sign In. `fault restore`, then Finish password update
     must show the completed message. `password-reconcile` returns 503 with the saved state unavailable: require
     `Saved password status is temporarily unavailable. Check again before continuing.`; Check password update after
     restore completes it. `password-update` fails before the provider commits: require
     `This attempt did not commit. Start a new password update to try again.` on the first reply, with Start new
     password update.
   - Session age. `$V session-age identitySecurity HOURS` moves that account's provider session starts back by HOURS
     each call. Run `session-age identitySecurity 23`: a reload stays signed in. Then run
     `session-age identitySecurity 2` (25 hours in total, not another 25): the next request lands on Sign In and
     `$V session-count identitySecurity` reports 0. This proves the hook's 24-hour exit, not elapsed wall-clock time.
8. **Account security two-factor.** With two-factor off, the row reads `Off` with a black Turn on link to
   `/auth/mfa-setup?next=/org/ORG/account/security` (URL-encoded); setup happens on that full page (`Scan the code`),
   never inline. The QR image and the typed setup key both encode the TOTP secret: never keep a screenshot that shows
   either. Hide them first with `evaluate_script` (`style.visibility = 'hidden'` on `img[alt^=QR]` and
   `[data-setup-key]`), and redact the image's `data:` URL and the key from any saved snapshot before packaging. Arm
   `$V network arm-hold PAGE auth/mfa/enroll` on Sign-in & security, then choose Turn on: skeletons hold the QR code and
   key while the code field stays disabled. `network release PAGE` shows them without moving the code field, and focus
   lands in `6-digit code from the app`. A fresh attempt with `network arm-fail PAGE auth/mfa/enroll` shows
   `Unable to start two-factor setup. Try again.`, and Try again starts a new enrollment. Type a wrong code: the sixth digit
   submits and shows the rejected-code state from step 1. Leave the page and choose Turn on again: a different setup key
   appears, because starting again replaces the abandoned unverified factor. Cancel setup leaves only once the server
   confirms it. With `network arm-fail PAGE auth/mfa/enroll/cancel`, Cancel setup shows
   `Unable to cancel two-factor setup. Try again.` and keeps the QR code and key. After `network restore PAGE`, Cancel setup
   again returns to Sign-in & security with the row reading `Off`, and `mfa-code` into any textbox there then fails with
   `No readable TOTP factor exists`. While a cancel is held (`arm-hold PAGE auth/mfa/enroll/cancel`), the code field,
   Verify and turn on, and Cancel setup are disabled; follow `← TroopToTask.com` before `network release PAGE` and the
   page stays on `/` after the response. Open setup again, keep a second `$V actor identitySecurity dashboard` context
   open, arm `network arm-hold PAGE auth/mfa/enroll/verify`, and run
   `$V mfa-code PAGE identitySecurity "6-digit code from the app"`: it submits on the sixth digit. While the response is
   held, Cancel setup and the code field are disabled and `list_network_requests` shows no cancel request.
   `network release PAGE` returns to `/org/ORG/account/security` with the row reading `On · Authenticator app`.
   `$V session-count identitySecurity` drops from 2 to 1, and the other context's next navigation lands on Sign In.
   Opening `/auth/mfa-setup` again shows `Two-factor is on` with Back to security, its three steps done. After setup, sign in
   again with `actor --form identitySecurity dashboard` in a new context: the challenge appears, and
   `mfa-code ... "Verification Code"` admits the session. With two-factor on, the row reads `On · Authenticator app`
   with a red Turn off. Turn off opens a red in-row panel with focus in the six-digit AUTHENTICATOR CODE field; Keep it
   on comes first, and Turn off two-factor stays disabled until six digits are in. Type a wrong code with native
   `type_text`, then choose Turn off two-factor (or press Enter): `Invalid authenticator code. Try again.` is tied to
   the field, the digits stay and focus returns to them. Keep it on restores the row with focus on Turn off. Reopen, fill the code with
   `$V mfa-code PAGE ROLE "AUTHENTICATOR CODE"` and confirm: require `Off`, `Two-factor is off.` and focus on Turn on.
   `identityMfa` (seeded factor) works for the turn-off path without setup. Removal shares the account's 10 codes per 15
   minutes with the sign-in challenge: after 10 wrong codes the 11th shows
   `Too many authenticator codes. Please wait before trying again.` and a reload still shows On.
   - Account menu prompt. With two-factor off, the account menu (sidebar name card) lists Turn on two-factor after
     Account, with a shield and `A code from your phone at sign-in`, linking to the same encoded setup URL. Follow it,
     hide the QR code and key, and finish setup with `mfa-code`: Sign-in & security reads `On · Authenticator app`, and
     the menu opened again lists only Account, What's new, Send feedback and Sign out. Turn off from the row, then open
     the menu again: Turn on two-factor is back. Neither change reloads the page;
     `performance.getEntriesByType('navigation')[0].name` keeps the first document's URL.
     `$V actor identityMfa dashboard` (seeded factor) never sees the item.
   - Protected change challenge. The inline `Verify your authenticator code before changing your email.` challenge is
     unreachable through normal use. The admission gate sends any session with a verified factor and only password
     assurance to `/auth/mfa-verify` before an action runs. Enabling two-factor in another session revokes the other sessions
     (provider `token_revoked`), so an open Security page returns to sign-in on its next submit. Record it as
     unreachable unless the gate changes.
9. **Suspended.** `$V actor --form identitySuspended dashboard` lands on `/suspended` with `Account Suspended`. Navigate
   to `/dashboard`, `/` and `/org/ORG_A/personnel`: each returns to `/suspended`. The page has no theme control; for
   dark, run `evaluate_script` `localStorage.setItem('theme', 'dark')` and reload. Use Sign out and require the public
   page.
10. **Logout and link errors.**
    - Local-only sign-out. Run `$V actor --form identityRecovery dashboard` (any identity actor works) and keep its
      Organization page open in this tab (A). Open a second tab in the same cookie jar with native `new_page` using the
      actor's `browserContext` value as `isolatedContext`, load the same Organization page and leave it unreloaded (B).
      In A choose Sign out in the account menu (sidebar name card); require `/`. In B, still rendered as signed in, do
      the same at 390 wide (choose Sign out in More) and require `/auth/logout`, status 200 for the
      POST, the title `Signed out on this browser.`, the notice
      `There is no active session on this browser. Sign-out on other devices has not been confirmed. Sign in again to retry signing out everywhere.`
      and a `Sign in` link to `/auth/login`, with no Try again form. Focus stays on the document body on arrival. Tab
      reaches `← TroopToTask.com`, Sign in, Privacy, Terms and Security, each with a visible 3px focus ring. Enter on
      Sign in opens the Sign In page. Bring each page to the front before resizing or capturing it; a background page
      keeps its old size. The failed sign-out state needs a provider error from the session read or the global
      revocation, which no control reaches: record it as unreachable. The step costs one sign-in and two sign-outs per
      viewport against the shared `/auth/*` limit.
    - Link errors. Signed out, open `/auth/logout` and require `/`. Open `/auth/confirm` with no query and
      `/auth/confirm?type=recovery&next=/auth/reset-password&token_hash=used-synthetic` and capture `Link unavailable`
      for the first and the invalid-link sign-in error after Continue for the second. Signed out, open
      `/auth/reset-password` and `/auth/accept-invite` and capture `Reset link unavailable` and `Invite unavailable`.
11. **Failure, busy and keyboard states.**
    - One profile save at a time. On Profile choose Edit, change First name and run
      `$V network arm-hold PAGE account-page/profile/save`. Choose Save, press Enter, and submit the form again from
      `evaluate_script` (`form:has(#firstName)`, not a Sign out form). Rank, First name, Last name, Cancel and Save
      (`Saving...`, `aria-busy`) are disabled, and `network state` lists one POST. `network release` closes the editor
      with `Profile updated.`, focus on Edit and the new name in the sidebar card. `network restore`.
    - Failed save keeps the draft. On Profile choose Edit, change Last name and Rank, fill First name with spaces only
      (the native `required` check admits it) and save. Require `Profile not saved` with `First name is required`, the
      other drafts kept, and unchanged values after reload. Step 7's incorrect-password submits cover Sign-in &
      security. A transport or provider failure is unreachable: the owned browser's origin allowlist makes native
      `emulate` refuse network conditions (`Network throttling is not supported when network blocking … is configured`),
      and no `network` or `server-source` family fails `/api/auth/update-password`; `account-page/profile/save` and
      `account-page/security/updateEmail` hold the other two.
    - Thrown save keeps the draft. On Profile choose Edit and change First name, then run the thrown-action snippet
      from [Helper controls](#helper-controls) with `tool evaluate_script` and Save. The URL stays on Profile with no
      error page, Rank, First name and Last name keep the draft, focus is on Rank, and an in-place `Profile not saved`
      alert reads `The request didn't complete. Try again.` Save again: the editor closes with `Profile updated.`, and
      the new name survives a reload. Capture both at 1280 and 390 with `scrollWidth` equal to `innerWidth`.
    - Busy state. Run `$V busy arm PAGE` before one submit in each form family: Sign In, Forgot Password, Confirm
      Continue, Set Up Account, and Profile or Sign-in & security. Press the submit, then save `$V busy state PAGE` and
      `$V busy restore PAGE`. The observer records every distinct submit label, `disabled` and `aria-busy` state, so a
      busy label shorter than a screenshot still appears. A full-page navigation discards it; record that as unobserved.
    - Account loading. On Profile run `$V network arm-hold PAGE account-page/security` and choose Sign-in & security
      (the reverse uses `account-page/profile`). At once the target link is current, a polite status reads
      `Loading Sign-in & security...` and the content has `aria-busy="true"`. After 150 ms the target's eyebrow, title
      and rows show their real labels and descriptions over placeholder bars. `network release`, then `network restore`.
      Every row's top and height match the loaded page at 1440, 1023 and 390; with `identityMfa` (two-factor on) the
      rows measure 117/117/116 px at 1440 on both pages, Profile 141/159/166 and Sign-in & security 137/163/168 at 1023,
      and Profile 161/159/206 and Sign-in & security 157/163/188 at 390, and each skeleton matches to the pixel. With
      two-factor off the Two-factor row loads 28 px shorter below 1280, since the skeleton cannot know the state. A
      short unit name that fits on one line at 390 makes Personnel records 20 px shorter.
    - Sidebar name failure. The sidebar's first-paint name read is server-side, which no `server-source` or `network`
      control reaches. Unit tests cover the email fallback and Profile's `Your name could not be loaded` with Retry. A
      long email fallback ends in an ellipsis inside the card.
    - two-factor status failure. Sign-in & security reads factors through the provider auth API, which no `server-source`
      (tables only) or `network` (same-origin) control reaches. Record the `Unavailable` row and Retry two-factor status
      as unreachable; the row reads `Unable to check your authenticator. Retry before changing two-factor.`
    - Profile Rank. With no saved rank, choose Add: Rank is not invalid when the editor opens and its first option reads
      `Rank`, with the hint `From the Army rank list`. Fill both names and save with Rank empty: `Select a rank.`
      appears as its field error, Rank becomes invalid and no request is sent; choosing a rank clears it.
    - Keyboard. Plain links (Terms of Use, Privacy Policy, inline auth links) show the app's 3px focus ring, not the
      browser outline. Tab through Confirm (`← TroopToTask.com`, `Continue to …`), Renew Invite (`← TroopToTask.com`,
      Email Address, Email Me a Fresh Setup Link, Sign in, Reset your password, Request access) and Profile after Edit
      (Rank, First name, Last name, Cancel, Save). Each stop needs a visible focus ring, and Enter or Space on the
      focused submit must act; Renew Invite's own limit is 5 per hour. For logout, Tab to the account nav's Sign out and
      press Enter; require the public page. The `/auth/logout` page's own tab order is part of step 10's local-only
      check.
12. **Web boundary.** Run signed-in as any actor (for example `manager`).
    - Headers. `curl -sI ORIGIN/auth/login` must show the Content-Security-Policy with
      `connect-src 'self' https://vitals.vercel-insights.com` and no provider or loopback origin, a `script-src` with a
      fresh `'nonce-…'` per request and no `'unsafe-inline'`, and `frame-ancestors 'none'`, `base-uri 'self'` and
      `form-action 'self'`, plus `X-Frame-Options: DENY`, `nosniff` and HSTS. Every inline `<script>` in the page carries
      that nonce. The browser has no provider client: Storage files open as navigations
      through `window.open`, and the two-factor QR code is a `data:` image.
    - Blocked requests. Navigate each page with `navigate_page` and an `initScript` that appends each
      `securitypolicyviolation` event's `violatedDirective`, `blockedURI` and `sourceFile` to `sessionStorage`; read it
      with `evaluate_script` after the page settles. Cover Dashboard, Organization home, Personnel, Calendar, Training,
      Critical Tasks, Onboarding, Settings General and Members, Account Profile and Security. Require no violation of any
      directive. Zod runs `jitless`, so it never probes `eval`; a `script-src` report with blocked URI `eval` is a
      regression.
    - Page data. With `evaluate_script`, fetch `location.pathname + '/__data.json'` and read
      `document.documentElement.outerHTML`. Neither may contain `access_token` or `refresh_token`, and `document.cookie`
      lists no auth cookie: the session stays in HttpOnly cookies. Save only field names and booleans, never values.
    - Unverified identity. Run `$V admission-probe notificationMember notificationOther`. The genuine session cookie
      must be admitted (303 from legacy `/account/security` to `/org/ORG/account/security`, and 200 on
      `/api/auth/mfa/status`) and every malformed or forged variant must get 303 to `/auth/login`; save its JSON, which
      withholds the genuine signature.
    - Sign-in limit. Sign-in allows 10 attempts per normalized email and 50 per address in 15 minutes, stored in the
      provider so every app instance shares them. One address's `/auth/*` budget of ten POSTs runs out first, so spend
      nine attempts for a nonexistent `@example.test` address with the service-only `check_durable_rate_limit` RPC
      against this worker's disposable provider (`session/provider.json`): bucket
      `sign-in:email:<sha256 of the lower-cased, trimmed address>`, window 900 seconds, maximum 10. In a fresh public
      context at 390 wide, submit that address in mixed case with a wrong password: require
      `Email or password is incorrect`. Submit again: require 429 with `Retry-After` in `get_network_request` and the
      notice `Too many requests. Please wait and try again.` above the kept email. Then run 25 `/auth/*` POSTs from
      that page with `evaluate_script`, each to a 400-character `/auth/` path so the first refusal carries it. Once the
      `/auth/*` budget is spent, the remaining refusals must add exactly one `security.rate_limit_exceeded` row for
      the address, with its `pathname` cut to 200 characters. Run this after the other form sign-ins.
    - Encoded paths. From a signed-in page, POST the sign-in form to `/%61uth/login?/login` with a nonexistent
      `@example.test` address. It shares the `/auth/*` budget with `/auth/login`: once the window's ten POSTs are spent,
      it returns 429 like the plain path. Run this last, because it spends the shared `/auth/*` budget that this
      recipe's form sign-ins also use.
13. **Appearance.** For the two-factor challenge, Forgot Password, Reset Password, Accept Invite, Request Access, Account
    Setup, Suspended, Profile and Sign-in & security screens, capture 1280x800 light and 390x844 dark, plus 1280x800
    dark and 390x844 light for one Auth Shell page. Auth Shell pages have no theme control: set the theme with
    `evaluate_script` `localStorage.setItem('theme', 'dark')` and reload, which clears in-page states such as a rejected
    code, so capture light first. Below 1024 px the shell stacks the chrome band, the form, then its steps or legal
    links; capture one Auth Shell page at 1023x900 too. Account pages take the theme chosen in the app frame. An
    emulated system color scheme does not change the app theme. Tab through each form: every field is reachable in order
    with a visible focus ring, Enter submits, and record whether each error is announced and associated with its field.
    Record any state captured in only one combination as such; 1280x800 light and 390x844 dark per screen is the
    required split. Also capture Profile and Sign-in & security at 1023 wide: the account nav becomes Profile and
    Sign-in & security tabs (plus Notifications and Feedback inside an Organization) with a Sign out row under them, and every row stacks its label over its value. From 1024 the
    nav returns beside the rows, which stay stacked until 1280, where label and value sit side by side. No width scrolls
    horizontally.
14. **Platform two-factor reset.** Run last for `identityMfa`: the reset removes its factor and sessions for the rest
    of the worker. Run `$V seed platform-admin`, sign `identityMfa` in with `actor --form` and `mfa-code`, and record
    `$V session-count identityMfa` (above 0). Open `$V actor platformReviewer admin/people` (its `wait_for` may time out
    while the page is signed in; list the pages) and find the member's page through the `identitymfa-` row.
    - Denied. In `orgAdmin` and `orgMember` contexts run `$V platform-request PAGE resetTwoFactor identityMfa '{}'`.
      Each returns 403 `Platform operator access is required.`; the session count, the `mail state` list and the
      member's Two-factor `On` do not change.
    - Reset. The person page shows `Reset two-factor` beside `Send password reset`. Click it: the `Reset two-factor?`
      dialog names the address. Cancel changes nothing. Confirm with the dialog's own button (two buttons share the
      name, so take its UID from a snapshot): `Two-factor reset. The member was emailed and signed out everywhere.`
      appears, Two-factor reads `Off` and the button is disabled. `session-count identityMfa` reads 0, `mail state`
      holds one `Two-factor was reset on your TroopToTask account` message to the member, and Activity shows
      `You reset two-factor for ADDRESS`. The person page's Recent activity lists only the member's own actions, so it
      stays empty. The member's old page returns to `/auth/login` on its next navigation.
    - Member afterwards. `$V actor --form identityMfa dashboard` reaches the dashboard without `/auth/mfa-verify`
      (the `wait_for` may time out; list the pages). Open Personnel in Organization A and the sidebar account menu:
      it offers `Turn on two-factor`. The unit picker has no such menu. Capture at 1280 and 390 (on a phone the
      item is a row in More).
    - Repeat. A second `platform-request … resetTwoFactor identityMfa '{}'` from the operator page returns 409
      `Two-factor is already off for this account.`; the new session and the email count stay as they were.

15. **Passkeys.** Start on a default worker, where passkeys are off: require no Sign in with a passkey button, no
    Passkeys row, and 404 `Passkey sign-in is not turned on.` from `POST /api/auth/passkey/sign-in/options`. (`restart`
    keeps `--passkeys`, so for a worker that already has it, `cleanup` and `launch` again.) Then run
    `restart --passkeys` with Supabase CLI 2.103.0 or later first on `PATH`; the app moves to `http://localhost:PORT`.
    A virtual authenticator belongs to one page: `$V passkey add PAGE EXACT_URL` attaches it, `passkey refuse PAGE`
    makes the next prompt fail as a closed one does, `passkey allow PAGE` restores it and `passkey state PAGE` lists
    its credentials without keys. Keep the whole journey on that page.
    - Add. `$V actor --form identitySecurity dashboard` (before step 8 gives it a factor), open Sign-in & security and
      attach the authenticator. Add a passkey focuses Current password. A wrong value shows
      `Current password is incorrect` on the field and creates no credential. Fill it with
      `$V password PAGE identitySecurity current "CURRENT PASSWORD" 1` and Continue: require `Passkey added.`, one
      discoverable `localhost` credential and focus on Add a passkey. Adding again on the same page reads
      `This device already has a passkey for your account.`
    - Notice. After that add, `mail state` holds one `delivered` message to the member, subject
      `A passkey was added to your TroopToTask account`, with no paths (`kind` reads `invitation` because it has no
      link). A refused password or prompt adds no message. Remove the passkey, run `mail fail 1` and add again: still
      `Passkey added.` and the row stays after reload, while the new message reads `failed`. The worker's private
      `app.log` shows `[auth-email] Resend rejected email with status: 503` without the address. `mail restore`.
    - While a prompt or request is pending, Rename, Remove and Add a passkey are disabled, and so is Sign In on the
      login page during a passkey sign-in. Leaving that page first opens no prompt and does not move the person.
    - Leave an open prompt. `passkey hold PAGE` leaves the next prompt unanswered. Start Sign in with a passkey, follow
      `Forgot password?` and `Back to sign in`, run `passkey allow PAGE` and press the button again: it signs in with no
      alert. Do the same with Add a passkey on an account with none, leaving through the sidebar and returning through
      the account menu's Account, then Sign-in & security: the second Add reads `Passkey added.`
    - Rename, reload and require the new name. `Added …` reads `Not used yet` until the first passkey sign-in.
    - Sign out and choose Sign in with a passkey: the dashboard opens, and `/auth/login?next=/org/ORG_A/personnel`
      lands on Personnel. With `passkey refuse`, the same button leaves the form as it was, with no alert and focus back
      on the button. Sign in with the password, then `passkey allow`. During Add, a refused prompt keeps the proof and
      offers Try again.
    - Remove asks for the password again. Reload and require `No passkeys yet`. The authenticator still holds the old
      credential, so the passkey button now reads `That passkey didn't work. Sign in with your password instead.`
    - Two-factor. `$V actor --form identityMfa dashboard`, finish the challenge with `mfa-code`, attach an
      authenticator to the page and add a passkey: the proof is Authenticator code. Sign out and sign in with the
      passkey: require `/auth/mfa-verify`, and that `/org/ORG_A/personnel` returns there until `mfa-code` passes.
    - Refusals. On a recovery link's Reset Password page, `evaluate_script` a `POST /api/account/passkeys/options` with
      body `{}` and `redirect: 'manual'`: it must redirect (a signed-in page answers 400 asking for proof). A suspended
      account that already holds a passkey gets the same alert as a removed one, and `session-count` reads 0.
    - Recovery reset. With a passkey saved and a second `actor --form identitySecurity` context open, run
      `auth-link PAGE recovery identitySecurity` in a fresh public context and continue. Require
      `Updating your password removes your passkeys and signs out your other devices.` above Update Password (capture at
      390x844). Fill both fields with `password PAGE identitySecurity next` as in step 3, update, and run
      `password-commit identitySecurity` after the visible success. The reset page reaches the dashboard, the other context's next navigation lands on Sign In,
      `session-count identitySecurity` reads 1, the passkey button answers `That passkey didn't work.` with the old
      credential and Sign-in & security reads `No passkeys yet`. For `identityMfa`, Continue asks for the code first.
      Then, in a fresh `actor --form identitySecurity` context, save a passkey and change the password on
      Sign-in & security: the passkey stays.
    - Failed removal. With a passkey saved, `fault arm password-passkeys` and reset through a new link: require
      `Your password changed, but your passkeys may not be removed yet.` with Finish password update and no success
      panel. The first context is signed out, and its passkey still signs in. `fault restore`, then Finish password
      update reaches the dashboard and the same passkey is refused. Each reset and retry counts toward the limit of five
      password updates in fifteen minutes.
    - Switch off. On a default worker the Reset Password page shows no passkey sentence, and a reset completes as in
      step 3.
    - Layout. The row and both forms at 390x844, 844x390 and 1280x800, and at 200% text (`<html>` font size `200%`),
      clip nothing.

Record provider-visible effects (Access Request rows, factor status through the Security page, suspension) separately
from visible UI. Owned worker cleanup discards the changed identity accounts.

## Gotchas

- Supabase TOTP is enabled only in the disposable verify provider's generated config; the repository
  `supabase/config.toml` leaves it off for local development. Every other auth, signup, password and rate-limit setting
  stays as configured.
- Form sign-ins (including `actor --form`), sign-outs and `/auth/confirm` Continue count against the shared `/auth/*`
  limit, including percent-encoded spellings of those paths; `/api/*` calls and Renew Invite (its own 5 per hour) do
  not. Authenticator codes have a separate durable limit of 10 per account per 15 minutes. A limited Continue shows
  `Too many requests. Please wait and try again.` before the action runs, so the link is not consumed. Budget the run
  across windows and record the 429 rather than retrying in a loop. Forgot Password also has its own durable limit of
  three requests per hour across normalized email and IP dimensions, independent of the shared auth limit. Provider
  limits apply separately.
- Native `get_network_request` prints request bodies, including filled passwords and codes. Never save its output for
  identity forms; use `list_network_requests` for status.
- `/auth/confirm` intentionally waits for an explicit button; a link prefetch does not consume the token. A used or
  expired token redirects to sign-in with an invalid-link error.
- A recovery or invite session is restricted to its password page until the password is set. Leaving through
  `Need to exit?` ends it.
- Deleting a factor in the provider does not end sessions, and its admin API cannot sign another account out. The
  platform reset revokes sessions through the `revoke_user_sessions` database function, so a reset that leaves
  `session-count` above 0 is a failure.
- `identitySuspended` keeps its suspension for the worker's lifetime. Platform administration's suspension journey uses
  its own seeded accounts and restores them through the UI.
