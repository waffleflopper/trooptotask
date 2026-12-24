# ADR 0015: Passkey sign-in

## Decision

A **User Account** may sign in with a passkey in place of its password. The password stays as the backup. Supabase Auth stores the passkeys, and the app keeps no table of its own.

The server owns each ceremony. The browser calls only our endpoints and `navigator.credentials`. The server calls Supabase and writes the httpOnly session cookies, so no token reaches page JavaScript and CSP `connect-src` stays `'self'`. The endpoints take and return plain JSON.

A passkey does not count as two-factor. Supabase gives a passkey session `aal1`, so an account with an authenticator app is still asked for its code.

Passkeys are off unless `PASSKEYS_ENABLED=true`. Off also stops accepting sessions that began with a passkey.

The production relying party ID is `trooptotask.org` and the only origin is `https://trooptotask.org`. **The relying party ID can never change.** Every saved passkey is bound to it, and a new value breaks all of them.

## Why

Supabase passkey support is experimental. Auth server 2.189.0 and 2.193.0 both accept a sign-in that skipped user verification, so the app checks the signed verification flag itself before it keeps a session.

Those versions also let a recovery or invite session add a passkey, and 2.189.0 lets a single-factor session add one to a two-factor account. The app's endpoints refuse both. A direct call to the Supabase auth API with a valid access token does not pass through the app.

## Password recovery

A password reset from a recovery link removes every passkey on the account and signs out every other session. The device doing the reset stays signed in. A password change while signed in and the invite flow keep passkeys. Asking for the reset email changes nothing.

The order is sign out the other sessions, list the passkeys, delete them, and sign out again. The reset completes only when a list read after a sign-out is empty, with three passes at most.

- Sessions go first. On auth server 2.189.0 a signed-out session's unexpired access token is refused at passkey registration, both start and verify, including a challenge started before the sign-out (`403 session_not_found`). One gap is left that the app cannot close: a registration that passed that check, then stalled inside the auth server until after the last list, still saves. It took a forced database lock to reproduce, and 184 timed races without one left no passkey behind.
- A second sign-out follows a removal. A passkey can sign in until it is deleted, and that new session could add another one.
- Signing out does not reach the Supabase Data API. The app and the auth API refuse a signed-out access token, but a direct Data API call with it still reads until the token expires. Password reset has always had this limit.

If one passkey cannot be removed, the others still are, and the other sessions are signed out once more. If a sign-out or a removal fails, the password has changed but the reset stays pending, and the reset page offers Finish password update. Passkeys that were not removed still work until it finishes. The pending attempt belongs to that recovery session and expires with its access token, after one hour. A new reset link cannot start another update before then, and the next one after that removes what is left.

Turn passkeys on in Supabase before setting `PASSKEYS_ENABLED=true`. With the switch on and passkeys off in Supabase, the list fails and every recovery reset stays pending, although the new password works. Do not skip that error: a saved passkey would work again once passkeys are back on in Supabase.

## Turning the switch off

With the switch off, a reset makes no passkey call, because hosted Supabase can refuse them. Saved passkeys stay with the auth server through any number of resets, and they work again when the switch goes back on. Someone who added a passkey to another person's account would get it back too. Before turning the switch on again, delete the saved passkeys with `auth.admin.passkey.deletePasskey`.

The switch does not reach Supabase. While passkeys stay on there, a saved passkey can still sign in through the Supabase API directly, so turn them off in Supabase as well.

## Constraints

Adding or removing a passkey needs fresh proof: the authenticator code when two-factor is on, otherwise the current password. Renaming needs none.

Removing a passkey on the Security page does not end sessions it already started.

Adding a passkey through the app emails the account owner, so they can act if it was not them. The send runs after the response (Vercel `waitUntil`), stops after 10 seconds and never fails the registration. A failure is only logged, and nothing retries it. Supabase Auth has no notification or hook for passkeys (checked in its 2.200.0 source), so a passkey added by calling the auth API directly sends no email.

Keep passkey settings out of `supabase/config.toml`. A `supabase config push` would otherwise send a local relying party to production.

Local passkey testing needs Supabase CLI 2.103.0 or newer, because older releases do not pass the settings to the auth server. Browse `http://localhost`, since an IP address cannot be a relying party ID. The [identity recipe](../../../.agents/skills/verify-trooptotask/features/identity-recovery-security.md) holds the steps.

No app association files exist yet. The iPhone and Android apps will need them and their own allowed origins.
