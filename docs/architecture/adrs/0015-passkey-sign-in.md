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

## Constraints

Adding or removing a passkey needs fresh proof: the authenticator code when two-factor is on, otherwise the current password. Renaming needs none.

A password change or reset keeps every passkey. Removing a passkey does not end sessions it already started.

Adding a passkey through the app emails the account owner, so they can act if it was not them. The send runs after the response (Vercel `waitUntil`), stops after 10 seconds and never fails the registration. A failure is only logged, and nothing retries it. Supabase Auth has no notification or hook for passkeys (checked in its 2.200.0 source), so a passkey added by calling the auth API directly sends no email.

Keep passkey settings out of `supabase/config.toml`. A `supabase config push` would otherwise send a local relying party to production.

Local passkey testing needs Supabase CLI 2.103.0 or newer, because older releases do not pass the settings to the auth server. Browse `http://localhost`, since an IP address cannot be a relying party ID. The [identity recipe](../../../.agents/skills/verify-trooptotask/features/identity-recovery-security.md) holds the steps.

No app association files exist yet. The iPhone and Android apps will need them and their own allowed origins.
