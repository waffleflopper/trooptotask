import { timingSafeEqual } from 'node:crypto';
import { createClient, type Session, type User } from '@supabase/supabase-js';
import { waitUntil } from '@vercel/functions';
import { z } from 'zod';
import { PUBLIC_SUPABASE_ANON_KEY, PUBLIC_SUPABASE_URL } from '$env/static/public';
import { checkDurableRateLimit } from '$lib/access/index.server';
import { auditLog } from '$lib/audit/index.server';
import type { Database, SupabaseClient } from '$lib/server/database';
import { passkeysEnabled } from '$lib/server/env';
import { readAccountSuspension } from './accountSuspension.server';
import { sendPasskeyAddedNotice } from './authEmailDelivery.server';
import type { AdmittedActor, PasskeyList, PasskeySummary } from './contracts';
import { admitMfaCodeAttempt } from './mfaCodeRateLimit.server';
import { getIdentitySessionScope, signWithAccountSecret } from './mfaGate.server';
import { verifyPasswordProof } from './passwordProof.server';

/*
 * Passkey ceremonies run on the server, so tokens stay in httpOnly cookies. The browser only
 * calls navigator.credentials with the options returned here and posts the result back.
 */

type Proof = 'password' | 'code';

export type PasskeyFailure =
	| {
			status:
				| 'off'
				| 'unauthorized'
				| 'invalid'
				| 'sign-in-rejected'
				| 'not-added'
				| 'expired'
				| 'exists'
				| 'full'
				| 'not-found'
				| 'unavailable';
	  }
	| { status: 'proof-required' | 'proof-rejected'; proof: Proof }
	| { status: 'limited'; retryAfterSeconds: number };

type Outcome<T> = ({ status: 'ok' } & T) | PasskeyFailure;

export type PasskeyAccountContext = {
	supabase: SupabaseClient;
	actor: AdmittedActor | null;
	user: User | null;
	session: Session | null;
};

const CEREMONY_MS = 5 * 60 * 1000;
const TICKET_CONTEXT = 'identity-passkey-registration:v1:';

const encoded = z
	.string()
	.max(16_384)
	.regex(/^[A-Za-z0-9_-]+$/);

/*
 * Only these fields reach the auth server. It reads JSON keys without regard to case, so passing
 * the browser's object through would let a second spelling replace the bytes checked here.
 */
const assertionCredential = z.object({
	id: encoded,
	rawId: encoded,
	type: z.literal('public-key'),
	response: z.object({
		clientDataJSON: encoded,
		authenticatorData: encoded,
		signature: encoded,
		userHandle: encoded.nullish()
	})
});

const attestationCredential = z.object({
	id: encoded,
	rawId: encoded,
	type: z.literal('public-key'),
	response: z.object({
		clientDataJSON: encoded,
		attestationObject: encoded,
		transports: z
			.array(z.enum(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']))
			.catch([])
			.optional()
	})
});

const signInRequest = z.object({ challengeId: z.uuid(), credential: assertionCredential });
const registrationRequest = z.object({ ticket: z.string().max(2048), credential: attestationCredential });
const renameRequest = z.object({ name: z.string().trim().min(1).max(120) });
const proofRequest = z.object({ password: z.string().max(1024).optional(), code: z.string().max(16).optional() });
const ticketPayload = z.object({
	userId: z.string(),
	sessionId: z.string(),
	challengeId: z.string(),
	expiresAt: z.number()
});

/* The auth server accepts a passkey sign-in that skipped the face, fingerprint or PIN check, so refuse it here. */
function userWasVerified(authenticatorData: string): boolean {
	const flags = Buffer.from(authenticatorData, 'base64url').at(32) ?? 0;
	const present = 0x01;
	const verified = 0x04;
	return (flags & (present | verified)) === (present | verified);
}

async function limit(
	namespace: string,
	dimensions: { name: string; value: string }[],
	maxRequests: number
): Promise<PasskeyFailure | null> {
	try {
		const decision = await checkDurableRateLimit({ namespace, dimensions, windowMs: 15 * 60 * 1000, maxRequests });
		if (!decision.limited) return null;
		return { status: 'limited', retryAfterSeconds: Math.max(1, Math.ceil(decision.retryAfterMs / 1000)) };
	} catch {
		return { status: 'unavailable' };
	}
}

function providerFailure(error: { code?: string; status?: number }, refused: PasskeyFailure): PasskeyFailure {
	if (error.code === 'too_many_passkeys') return { status: 'full' };
	if (error.code === 'webauthn_credential_exists') return { status: 'exists' };
	return !error.status || error.status >= 500 ? { status: 'unavailable' } : refused;
}

function summarize(passkey: {
	id: string;
	friendly_name?: string;
	created_at: string;
	last_used_at?: string;
}): PasskeySummary {
	return {
		id: passkey.id,
		name: passkey.friendly_name || 'Passkey',
		createdAt: passkey.created_at,
		lastUsedAt: passkey.last_used_at ?? null
	};
}

function detachedAuthClient() {
	return createClient<Database>(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY, {
		auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
	});
}

export async function startPasskeySignIn({
	ip
}: {
	ip: string;
}): Promise<Outcome<{ challengeId: string; options: object }>> {
	if (!passkeysEnabled()) return { status: 'off' };
	const refused = await limit('passkey-sign-in-options', [{ name: 'ip', value: ip }], 50);
	if (refused) return refused;
	const { data, error } = await detachedAuthClient().auth.passkey.startAuthentication();
	if (error) return { status: 'unavailable' };
	return { status: 'ok', challengeId: data.challenge_id, options: { ...data.options, userVerification: 'required' } };
}

/*
 * Ends a session the app will not keep, at the auth server and in the cookies. setSession can fail
 * before or after saving, so the request client signs out only if it holds this session. One that
 * still holds an earlier session keeps it.
 */
async function discardSession(
	supabase: SupabaseClient,
	provider: ReturnType<typeof detachedAuthClient>,
	accessToken: string
): Promise<void> {
	try {
		const { data } = await supabase.auth.getSession();
		if (data.session?.access_token === accessToken) {
			await supabase.auth.signOut({ scope: 'local' });
			return;
		}
	} catch {
		// Revoke below even when the request client cannot be read.
	}
	await provider.auth.admin.signOut(accessToken, 'local').catch(() => null);
}

/*
 * The new session is held on a throwaway client until every check has passed, so a refused
 * sign-in never writes a cookie.
 */
export async function finishPasskeySignIn(
	{ supabase }: { supabase: SupabaseClient },
	body: unknown,
	{ ip }: { ip: string }
): Promise<Outcome<{ mfaPending: boolean }>> {
	if (!passkeysEnabled()) return { status: 'off' };
	const refused = await limit('passkey-sign-in', [{ name: 'ip', value: ip }], 50);
	if (refused) return refused;
	const input = signInRequest.safeParse(body);
	if (!input.success) return { status: 'invalid' };

	const reject = async (): Promise<PasskeyFailure> => {
		await auditLog(
			{ action: 'auth.login_failure', resourceType: 'user', severity: 'warning', details: { method: 'passkey' } },
			{ userId: null }
		);
		return { status: 'sign-in-rejected' };
	};
	const { challengeId, credential } = input.data;
	if (!userWasVerified(credential.response.authenticatorData)) return reject();

	const provider = detachedAuthClient();
	const { data, error } = await provider.auth.passkey.verifyAuthentication({
		challengeId,
		credential: {
			...credential,
			response: { ...credential.response, userHandle: credential.response.userHandle ?? undefined },
			clientExtensionResults: {}
		}
	});
	if (error) {
		const failure = providerFailure(error, { status: 'sign-in-rejected' });
		return failure.status === 'sign-in-rejected' ? reject() : failure;
	}
	const session = data.session;
	if (!session?.access_token) return { status: 'unavailable' };

	// The provider has signed them in, so every way out of here except success ends that session.
	let kept = false;
	try {
		if (!session.refresh_token || session.user.id !== data.user?.id) return { status: 'unavailable' };

		const suspended = await readAccountSuspension({ supabase: provider }, session.user.id);
		if (suspended === true) return await reject();
		const assurance = await provider.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
		if (suspended !== false || assurance.error) return { status: 'unavailable' };

		const written = await supabase.auth.setSession({
			access_token: session.access_token,
			refresh_token: session.refresh_token
		});
		if (written.error || written.data.session?.user.id !== session.user.id) return { status: 'unavailable' };

		await auditLog(
			{ action: 'auth.login_success', resourceType: 'user', details: { email: session.user.email, method: 'passkey' } },
			{ userId: null }
		);
		kept = true;
		return {
			status: 'ok',
			mfaPending: assurance.data.currentLevel === 'aal1' && assurance.data.nextLevel === 'aal2'
		};
	} finally {
		if (!kept) await discardSession(supabase, provider, session.access_token);
	}
}

/* Sessions from an unfinished invite or recovery link have no actor, and neither does one awaiting a code. */
function accountScope({ actor, user, session }: PasskeyAccountContext) {
	const scope = getIdentitySessionScope(session, user);
	return actor && user && scope?.userId === actor.userId ? { ...scope, user } : null;
}

/* The same proof the Security page asks for elsewhere: a current code with two-factor on, else the password. */
async function refuseWithoutProof(
	supabase: SupabaseClient,
	user: User,
	body: unknown,
	ip: string
): Promise<PasskeyFailure | null> {
	const input = proofRequest.safeParse(body);
	if (!input.success) return { status: 'invalid' };
	const { data: factors, error: lookupError } = await supabase.auth.mfa.listFactors();
	if (lookupError) return { status: 'unavailable' };
	const totp = factors.all.find((factor) => factor.factor_type === 'totp' && factor.status === 'verified');

	if (totp) {
		const { code } = input.data;
		if (!code || !/^\d{6}$/.test(code)) return { status: 'proof-required', proof: 'code' };
		const admission = await admitMfaCodeAttempt(user.id);
		if (admission.status === 'limited') return admission;
		if (admission.status !== 'admitted') return { status: 'unavailable' };
		const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: totp.id, code });
		return error ? { status: 'proof-rejected', proof: 'code' } : null;
	}

	const { password } = input.data;
	if (!password || !user.email) return { status: 'proof-required', proof: 'password' };
	const refused = await limit(
		'passkey-password',
		[
			{ name: 'user', value: user.id },
			{ name: 'ip', value: ip }
		],
		10
	);
	if (refused) return refused;
	const proof = await verifyPasswordProof(user.id, user.email, password);
	if (proof === 'incorrect') return { status: 'proof-rejected', proof: 'password' };
	return proof === 'accepted' ? null : { status: 'unavailable' };
}

export async function readIdentityPasskeys({
	supabase,
	actor
}: Pick<PasskeyAccountContext, 'supabase' | 'actor'>): Promise<PasskeyList | null> {
	if (!passkeysEnabled() || !actor) return null;
	try {
		const { data, error } = await supabase.auth.passkey.list();
		if (error || !Array.isArray(data)) return { status: 'unavailable' };
		return {
			status: 'ready',
			passkeys: data.map(summarize).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
		};
	} catch {
		return { status: 'unavailable' };
	}
}

/*
 * The proof is checked before the challenge is issued, so a browser prompt never creates a passkey
 * that is then refused. The signed ticket ties the second step to that proof and to this session.
 */
export async function startPasskeyRegistration(
	context: PasskeyAccountContext,
	body: unknown,
	{ ip }: { ip: string }
): Promise<Outcome<{ ticket: string; options: object }>> {
	if (!passkeysEnabled()) return { status: 'off' };
	const scope = accountScope(context);
	if (!scope) return { status: 'unauthorized' };
	const refused = await refuseWithoutProof(context.supabase, scope.user, body, ip);
	if (refused) return refused;

	const { data, error } = await context.supabase.auth.passkey.startRegistration();
	if (error) return providerFailure(error, { status: 'not-added' });
	const payload = Buffer.from(
		JSON.stringify({
			userId: scope.userId,
			sessionId: scope.sessionId,
			challengeId: data.challenge_id,
			expiresAt: Date.now() + CEREMONY_MS
		})
	).toString('base64url');
	return {
		status: 'ok',
		ticket: `${payload}.${signWithAccountSecret(TICKET_CONTEXT, payload).toString('base64url')}`,
		options: {
			...data.options,
			authenticatorSelection: { ...data.options.authenticatorSelection, userVerification: 'required' }
		}
	};
}

function openTicket(ticket: string) {
	const [payload, signature, ...rest] = ticket.split('.');
	if (!payload || !signature || rest.length) return null;
	const expected = signWithAccountSecret(TICKET_CONTEXT, payload);
	const actual = Buffer.from(signature, 'base64url');
	if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
	const parsed = ticketPayload.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
	return parsed.success && parsed.data.expiresAt > Date.now() ? parsed.data : null;
}

export async function finishPasskeyRegistration(
	context: PasskeyAccountContext,
	body: unknown
): Promise<Outcome<{ passkey: PasskeySummary }>> {
	if (!passkeysEnabled()) return { status: 'off' };
	const scope = accountScope(context);
	if (!scope) return { status: 'unauthorized' };
	const input = registrationRequest.safeParse(body);
	if (!input.success) return { status: 'invalid' };
	const ticket = openTicket(input.data.ticket);
	if (!ticket || ticket.userId !== scope.userId || ticket.sessionId !== scope.sessionId) return { status: 'expired' };

	const { credential } = input.data;
	const { data, error } = await context.supabase.auth.passkey.verifyRegistration({
		challengeId: ticket.challengeId,
		credential: { ...credential, clientExtensionResults: {} }
	});
	if (error) {
		return error.code === 'webauthn_challenge_expired' || error.code === 'webauthn_challenge_not_found'
			? { status: 'expired' }
			: providerFailure(error, { status: 'not-added' });
	}
	/*
	 * The passkey now exists at the provider, so nothing here may fail the request.
	 * The send runs past the response, and Vercel keeps the function alive until it settles.
	 */
	if (scope.user.email) waitUntil(sendPasskeyAddedNotice(scope.user.email));
	await auditLog(
		{ action: 'auth.passkey_added', resourceType: 'user', resourceId: scope.userId },
		{ userId: scope.userId }
	);
	return { status: 'ok', passkey: summarize(data) };
}

export async function renamePasskey(
	context: PasskeyAccountContext,
	id: string,
	body: unknown
): Promise<Outcome<object>> {
	if (!passkeysEnabled()) return { status: 'off' };
	if (!accountScope(context)) return { status: 'unauthorized' };
	const input = renameRequest.safeParse(body);
	if (!input.success || !z.uuid().safeParse(id).success) return { status: 'invalid' };
	const { error } = await context.supabase.auth.passkey.update({ passkeyId: id, friendlyName: input.data.name });
	if (error) return providerFailure(error, { status: 'not-found' });
	return { status: 'ok' };
}

export async function removePasskey(
	context: PasskeyAccountContext,
	id: string,
	body: unknown,
	{ ip }: { ip: string }
): Promise<Outcome<object>> {
	if (!passkeysEnabled()) return { status: 'off' };
	const scope = accountScope(context);
	if (!scope) return { status: 'unauthorized' };
	if (!z.uuid().safeParse(id).success) return { status: 'invalid' };
	const refused = await refuseWithoutProof(context.supabase, scope.user, body, ip);
	if (refused) return refused;
	const { error } = await context.supabase.auth.passkey.delete({ passkeyId: id });
	if (error) return providerFailure(error, { status: 'not-found' });
	await auditLog(
		{ action: 'auth.passkey_removed', resourceType: 'user', resourceId: scope.userId },
		{ userId: scope.userId }
	);
	return { status: 'ok' };
}

/*
 * A password recovery removes every passkey, so one added by whoever got in earlier stops working. Returns how
 * many the account listed, or null when they may not all be gone. With the switch off it makes no passkey call,
 * because an auth server with passkeys turned off refuses them.
 */
export async function removePasskeysForRecovery(supabase: SupabaseClient, userId: string): Promise<number | null> {
	if (!passkeysEnabled()) return 0;
	const listed = await supabase.auth.passkey.list().catch(() => null);
	if (!listed || listed.error || !Array.isArray(listed.data)) return null;

	// One that cannot be removed must not leave the others working.
	let removed = 0;
	let failed = false;
	for (const { id } of listed.data) {
		const deleted = await supabase.auth.passkey.delete({ passkeyId: id }).catch(() => null);
		if (deleted && !deleted.error) removed += 1;
		// 404 means another request removed it after the list was read.
		else if (deleted?.error?.status !== 404) failed = true;
	}
	if (removed) {
		await auditLog(
			{
				action: 'auth.passkey_removed',
				resourceType: 'user',
				resourceId: userId,
				details: { method: 'password_recovery', count: removed }
			},
			{ userId }
		);
	}
	return failed ? null : listed.data.length;
}
