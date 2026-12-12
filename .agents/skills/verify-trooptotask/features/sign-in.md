---
area: identity
covers:
  - src/routes/auth/login/**
  - src/routes/auth/logout/**
  - src/routes/+layout.server.ts
  - src/routes/org/[orgId]/account/profile/**
  - src/hooks.server.ts
  - src/features/identity/login.server.ts
  - src/features/identity/signOut.server.ts
  - src/features/identity/signInRateLimit.server.ts
  - src/features/identity/redirects.ts
  - src/features/identity/publicRoutes.server.ts
  - src/features/identity/viewer.server.ts
  - src/features/identity/requestSession.server.ts
  - src/features/identity/supabaseSession.server.ts
  - src/features/identity/authCookies.server.ts
  - src/features/identity/ProfilePage.svelte
  - src/features/identity/AccountShell.svelte
  - src/features/identity/account*Profile*.ts
  - src/features/identity/accountLabel.ts
  - src/features/identity/userProfile.server.ts
  - src/routes/org/[orgId]/account/+layout.svelte
---

# Sign in and sign out

An existing member signs in to the organization and signs out from their account pages. A visitor can reach the sign-in
form and the reviewed access/help paths without an account.

## Sub-features

- `sign-in-gate`: the public `Sign In` link opens the email/password form.
- `member-sign-in`: a synthetic member reaches their organization through the normal form.
- `account-entry`: the signed-in person's name at the foot of the sidebar opens the account menu with Account and Sign
  out.
- `sign-out`: leaving the session returns to the public site.
- `account-profile`: Account opens Profile inside the Organization frame; its rank list and saved rank persist
  independently of any Organization rank catalog.
- `sign-in-landing`: sign-in opens the Organization the person used last, the Units list when that is unclear,
  and a waiting page when they have no Organization. Steps are under [Sign-in landing](#sign-in-landing).
- `sign-in-error`: an incorrect password leaves the form available with a clear error; a transport failure shows its
  error above the form and re-enables it, with no separate retry control.

## How to get to it (user POV)

Choose `Sign In` from the public header or footer, or follow an authenticated-page redirect to `/auth/login`. After
signing in, choose your name at the foot of the app sidebar (`Your account`) and then `Sign out` in the account menu.
The sign-in form also links to password reset, setup-link renewal, and access request.

## Driving it with verify:app

Keep public and signed-in pages in separate contexts.

1. Open the owned origin from `doctor` in a fresh browser context with `tool new_page`; use a fresh snapshot to choose
   the public `Sign In` link. The form has `Email Address`, `Password` with `Forgot password?` on its label row and an
   inline `Show password` button at the end of the field, and `Sign In`; the primary button has `data-testid="login-submit"`. Under the rule,
   `Setup link expired?` offers `Request a fresh one` (`/auth/renew-invite`) and `Unit not on TroopToTask?` offers
   `Request access`.
2. Run `$V actor --form manager personnel` (with `V` from the [feature map](README.md)). This fills and submits the
   visible form with the private synthetic account. Record its returned page ID and organization ID, then take a
   snapshot. Expect an `/org/<orgId>/personnel` page, `Verification Organization A`, and a `Personnel` navigation link.
3. In that page's latest snapshot, click the sidebar button whose name ends in `account menu`. Expect a `menu` with the
   menuitems Account, What's new, Send feedback and Sign out, plus `Turn on two-factor` when two-factor authentication
   is off. Choose Account: expect `/org/<orgId>/account/profile` with the Account nav (Profile, Sign-in & security,
   Notifications, Feedback) and a Sign out button.
4. Open the account menu again and click the fresh `Sign out` menuitem UID. Snapshot again: the URL is `/`, the public
   `Sign In` link returns, and the organization navigation is absent. A fresh login is needed for later feature files.
5. In a separate public tab, submit an incorrect synthetic password once. Capture the form before and after: it remains
   usable and says `Email or password is incorrect`; there is no Organization page. Avoid repeated attempts that consume
   the sign-in rate limit. If the login request fails at the transport boundary, capture the error notice and the
   re-enabled form (there is no retry button), then submit the form again after recovery.

6. **Account profile rank.** Sign in again with `npm run --silent verify:app -- login viewer --worker "$WORKER"`, open
   Organization A, choose the sidebar name card and then Account. Expect `/org/<orgId>/account/profile` with the
   `Profile` heading and the breadcrumb `Account › Profile`; the Organization frame stays. Choose Edit (or Add with no
   saved name) and snapshot the `Rank` select: after `Rank` it offers exactly these 28 options in this order:
   `PV1, PV2, PFC, SPC, CPL, SGT, SSG, SFC, MSG, 1SG, SGM, CSM, WO1, CW2, CW3, CW4, CW5, 2LT, 1LT, CPT, MAJ, LTC, COL, BG, MG, LTG, GEN, CIV`.
   Retired codes such as `SP4` and other services' codes are absent. Record the current first name, last name and rank.
   Choose a different rank (for example `SFC`), fill names if empty, select `Save` and capture `Profile updated.`; the
   sidebar name card shows the new rank and name without a reload. Reload and confirm the saved rank is selected after
   Edit. Restore the original rank through the same form when one existed and reload again. The form requires a rank, so
   a profile that started without one cannot be cleared; record the saved values instead, and owned worker cleanup
   discards them. The select offers no invalid value; the profile server tests cover invalid-rank rejection.

7. **Auth Shell appearance, keyboard and logout entry.** Capture Sign In at 1280x800 light and dark, 1023x900 light, and
   390x844 light and dark. Signed-out Auth Shell pages have no theme control; signed-in ones expose `Toggle theme`.
   For Sign In run `evaluate_script`
   `localStorage.setItem('theme', 'dark')` and reload. From the Email Address field, Tab reaches Password, Show
   password, Forgot password and Sign In in visible order with a focus ring; Show password switches the field to text
   and renames itself Hide password; Enter in Password submits. A submit with both fields empty shows the required-field
   state without a request. After a member signs in, opening `/auth/login` without `reauth=1` redirects to the dashboard.
   A GET of `/auth/logout` returns to `/`; its page renders only after a sign-out POST that fails or completes locally, which no
   visible signed-out control reaches. Two-factor, recovery, invite, request access and suspension journeys live in
   [identity recovery and security](identity-recovery-security.md).

8. **Login notices.** Whenever the sign-in form renders, it shows a `DHA network access` warning above the form saying DHA
   networks put trooptotask.org in read-only mode and that a personal device or standard Army NIPR still works. It does
   not block the form. In the signed-in page open `/auth/login?reauth=1`: the form remains available and shows
   `Re-enter your password to confirm your identity and continue.` In a separate public context open
   `/auth/login?error=auth_link_invalid`: the form shows the invalid-or-expired email-link notice and directs the
   visitor to request a fresh account setup link or password reset email.

## Sign-in landing

Sign-in redirects to `/dashboard`, which decides where the person lands, first match wins: `?show=all` shows the list; any
pending invitation shows the list with `Invitations` first; exactly one Organization opens it; the Organization recorded
in the `last_organization` cookie opens when it is still in the person's list; no Organization shows `Waiting for an
invitation`; anything else shows the list. Opening any Unit writes the cookie as `<userId>:<organizationId>`
(`SameSite=Lax`, path `/`, one year) from the browser after the navigation commits; hover preloading never writes it.
`$V actor ROLE dashboard` opens `/dashboard?show=all`, so use
`navigate_page` to plain `/dashboard` for each step, or `$V actor --form ROLE dashboard` to submit the real form.

1. **No Organization.** `$V actor orgCreator dashboard`, then navigate to `/dashboard`. Expect the title
   `Units - Troop to Task`, the heading `Waiting for an invitation`, the signed-in email, a `Create an
Organization` link to `/org/new` and no `Member of` list. Capture at 390x844 and 1280x800.
2. **One Organization.** `$V actor manager dashboard`, then navigate to `/dashboard`: the URL becomes
   `/org/<orgId>` and the title reads `Verification Organization A — Dashboard`.
3. **Several, no cookie.** `$V actor calendarSwitch dashboard`, then `/dashboard`: the list with A and B under `Member
of`.
4. **Several, last visited.** Open B from the list, navigate to `/dashboard`: B opens. From B's switcher, hover A
   without clicking, then navigate to `/dashboard`: B still opens. Visit A, navigate to `/dashboard`:
   A opens. `/dashboard?show=all` still shows the list, and the `Switch unit` menu's `Manage Units`
   reaches it.
5. **Stale cookie.** Set it with `evaluate_script` (`document.cookie = 'last_organization=...; Path=/'`). A value
   naming an Organization the person is not in (`<theirUserId>:<random uuid>`) and a value
   naming another person (`<otherUserId>:<A's id>`) both land on the list. Restoring a valid value by opening B lands in B.
6. **Invitations first.** As `orgOwner` invite `orgInvitee` from Settings → Members, then as `orgInvitee` navigate to
   `/dashboard`: the list with `Invitations` and `Accept`/`Decline invitation to Verification Organization A`, not a
   redirect. Capture at 390x844 and 1280x800. Revoke the invitation afterwards.

## Gotchas

- `actor --form` and `login` create an isolated browser context; a public tab in another context does not share its
  session.
- The password stays in private worker state and must not be copied into proof files.
- Auth Shell labels and buttons are styled upper case, and Chromium's accessible names follow the rendered case
  (`textbox "EMAIL ADDRESS"`, `button "SIGN IN"`). Match names case-insensitively; the helpers do.
- Access request and password recovery involve separate delivery and review paths; following their links does not prove
  completion.
- A provider outage can return `503` at logout; record that outcome and the recovery link instead of calling it a
  successful sign-out. The no-session logout page is a separate entry path.
