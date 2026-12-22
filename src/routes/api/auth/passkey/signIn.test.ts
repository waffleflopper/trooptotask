import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createServerClient } from '@supabase/ssr';
import { POST as options } from './sign-in/options/+server';
import { POST as verify } from './sign-in/verify/+server';

const { audit, limit, provider } = vi.hoisted(() => ({
	audit: vi.fn(),
	limit: vi.fn(),
	provider: {
		auth: {
			passkey: { startAuthentication: vi.fn(), verifyAuthentication: vi.fn() },
			mfa: { getAuthenticatorAssuranceLevel: vi.fn() },
			admin: { signOut: vi.fn() }
		},
		rpc: vi.fn()
	}
}));
vi.mock('$env/dynamic/private', () => ({ env: process.env }));
vi.mock('@supabase/supabase-js', async (original) => ({ ...(await original()), createClient: () => provider }));
vi.mock('$lib/audit/index.server', () => ({ auditLog: audit }));
vi.mock('$lib/server/supabase', () => ({ getAdminClient: () => ({ rpc: limit }) }));

const userId = '11111111-1111-4111-8111-111111111111';
const challengeId = '22222222-2222-4222-8222-222222222222';
const session = { access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', user: { id: userId } };
const PRESENT = 0x01;
const VERIFIED = 0x04;

function authenticatorData(flags: number) {
	const bytes = Buffer.alloc(37);
	bytes[32] = flags;
	return bytes.toString('base64url');
}

const credential = (flags = PRESENT | VERIFIED) => ({
	id: 'credential',
	rawId: 'credential',
	type: 'public-key',
	response: { clientDataJSON: 'client', authenticatorData: authenticatorData(flags), signature: 'signature' }
});

async function signIn(body: object = {}) {
	const setSession = vi.fn().mockResolvedValue({ data: { session }, error: null });
	const response = await verify({
		request: new Request('http://localhost/api/auth/passkey/sign-in/verify', {
			method: 'POST',
			body: JSON.stringify({ challengeId, credential: credential(), ...body })
		}),
		locals: { supabase: { auth: { setSession } } },
		getClientAddress: () => '198.51.100.1'
	} as unknown as Parameters<typeof verify>[0]);
	return { response, setSession, body: (await response.json()) as Record<string, unknown> };
}

const assurance = (currentLevel: string, nextLevel: string) => ({ data: { currentLevel, nextLevel }, error: null });

beforeEach(() => {
	vi.resetAllMocks();
	vi.stubEnv('PASSKEYS_ENABLED', 'true');
	limit.mockResolvedValue({ data: [{ limited: false, retry_after_ms: 0 }], error: null });
	provider.auth.passkey.startAuthentication.mockResolvedValue({
		data: { challenge_id: challengeId, options: { challenge: 'abc', userVerification: 'preferred' } },
		error: null
	});
	provider.auth.passkey.verifyAuthentication.mockResolvedValue({
		data: { session, user: { id: userId } },
		error: null
	});
	provider.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(assurance('aal1', 'aal1'));
	provider.auth.admin.signOut.mockResolvedValue({ error: null });
	provider.rpc.mockResolvedValue({ data: false, error: null });
});

describe('passkey sign-in', () => {
	it('refuses both steps without calling the provider while the switch is off', async () => {
		vi.stubEnv('PASSKEYS_ENABLED', 'false');
		const started = await options({ getClientAddress: () => '198.51.100.1' } as unknown as Parameters<
			typeof options
		>[0]);
		const finished = await signIn();
		expect([started.status, finished.response.status]).toEqual([404, 404]);
		expect(provider.auth.passkey.startAuthentication).not.toHaveBeenCalled();
		expect(provider.auth.passkey.verifyAuthentication).not.toHaveBeenCalled();
		expect(finished.setSession).not.toHaveBeenCalled();
	});

	it('asks the browser to require a face, fingerprint or PIN check', async () => {
		const response = await options({ getClientAddress: () => '198.51.100.1' } as unknown as Parameters<
			typeof options
		>[0]);
		expect(await response.json()).toEqual({
			challengeId,
			options: { challenge: 'abc', userVerification: 'required' }
		});
	});

	it('writes the session only after the checks and returns the safe return path', async () => {
		const { response, setSession, body } = await signIn({ next: '/org/unit/calendar?month=2026-10#week' });
		expect(response.status).toBe(200);
		expect(body).toEqual({ redirectTo: '/org/unit/calendar?month=2026-10#week' });
		expect(setSession).toHaveBeenCalledWith({
			access_token: 'synthetic-access',
			refresh_token: 'synthetic-refresh'
		});
		expect(audit.mock.calls.map(([event]) => event.action)).toEqual(['auth.login_success']);
	});

	it('drops an off-site return path', async () => {
		expect((await signIn({ next: 'https://evil.example/' })).body).toEqual({ redirectTo: '/dashboard' });
	});

	it('still sends an account with two-factor to enter its code', async () => {
		provider.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(assurance('aal1', 'aal2'));
		expect((await signIn({ next: '/dashboard' })).body).toEqual({
			redirectTo: '/auth/mfa-verify?next=%2Fdashboard'
		});
	});

	it('refuses a passkey that skipped the person check, which the provider would accept', async () => {
		const { response, setSession } = await signIn({ credential: credential(PRESENT) });
		expect(response.status).toBe(401);
		expect(provider.auth.passkey.verifyAuthentication).not.toHaveBeenCalled();
		expect(setSession).not.toHaveBeenCalled();
		expect(audit.mock.calls.map(([event]) => event.action)).toEqual(['auth.login_failure']);
	});

	it('forwards only the fields it checked, so a second spelling cannot replace them', async () => {
		const checked = credential();
		await signIn({
			credential: { ...checked, response: { ...checked.response, AuthenticatorData: authenticatorData(PRESENT) } }
		});
		expect(provider.auth.passkey.verifyAuthentication.mock.calls[0]?.[0]).toEqual({
			challengeId,
			credential: { ...checked, clientExtensionResults: {} }
		});
	});

	it.each([
		['a passkey the provider does not accept', 'refused'],
		['a suspended account', 'suspended']
	])('refuses %s with the same words and writes no session', async (_, kind) => {
		if (kind === 'refused') {
			provider.auth.passkey.verifyAuthentication.mockResolvedValue({
				data: null,
				error: { status: 400, code: 'webauthn_verification_failed' }
			});
		} else provider.rpc.mockResolvedValue({ data: true, error: null });
		const { response, setSession, body } = await signIn();
		expect(response.status).toBe(401);
		expect(body).toEqual({ error: "That passkey didn't work. Sign in with your password instead." });
		expect(setSession).not.toHaveBeenCalled();
		expect(provider.auth.admin.signOut).toHaveBeenCalledTimes(kind === 'suspended' ? 1 : 0);
		expect(audit.mock.calls.map(([event]) => event.action)).toEqual(['auth.login_failure']);
	});

	it('writes no session when suspension cannot be read', async () => {
		provider.rpc.mockResolvedValue({ data: null, error: { message: 'synthetic' } });
		const { response, setSession } = await signIn();
		expect(response.status).toBe(503);
		expect(setSession).not.toHaveBeenCalled();
		expect(provider.auth.admin.signOut).toHaveBeenCalledTimes(1);
	});

	it('stops at the rate limit before reaching the provider', async () => {
		limit.mockResolvedValue({ data: [{ limited: true, retry_after_ms: 90_000 }], error: null });
		const { response, setSession } = await signIn();
		expect(response.status).toBe(429);
		expect(response.headers.get('Retry-After')).toBe('90');
		expect(provider.auth.passkey.verifyAuthentication).not.toHaveBeenCalled();
		expect(setSession).not.toHaveBeenCalled();
	});
});

describe('a passkey sign-in that fails after the provider signed the person in', () => {
	const token = (sessionId: string) =>
		[{ alg: 'HS256' }, { sub: userId, session_id: sessionId, exp: Math.floor(Date.now() / 1000) + 3600 }, 'signature']
			.map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
			.join('.');

	/* The real request client over a cookie jar, so the test sees what the browser would be left holding. */
	async function signInWithCookies({ providerDown = false, earlier = false } = {}) {
		const issued = token('issued');
		provider.auth.passkey.verifyAuthentication.mockResolvedValue({
			data: { session: { ...session, access_token: issued }, user: { id: userId } },
			error: null
		});
		const jar = new Map<string, string>();
		if (earlier) {
			const stored = { access_token: token('earlier'), refresh_token: 'earlier-refresh', expires_at: 4_000_000_000 };
			jar.set('sb-auth-auth-token', `base64-${Buffer.from(JSON.stringify(stored)).toString('base64url')}`);
		}
		const held = () => [...jar.values()].join('');
		const before = held();
		const revoked: string[] = [];
		provider.auth.admin.signOut.mockImplementation(async (accessToken: string) => {
			revoked.push(accessToken);
			return { error: null };
		});
		const supabase = createServerClient('https://auth.example.test', 'anon', {
			cookies: {
				getAll: () => [...jar].map(([name, value]) => ({ name, value })),
				setAll: (cookies) => {
					for (const { name, value } of cookies)
						if (value) jar.set(name, value);
						else jar.delete(name);
				}
			},
			global: {
				fetch: async (input, init) => {
					const url = String(input);
					if (url.includes('/logout')) {
						revoked.push(new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '');
						return new Response(null, { status: 204 });
					}
					return providerDown
						? Response.json({ message: 'synthetic outage' }, { status: 503 })
						: Response.json({ id: userId, email: 'synthetic@example.test' });
				}
			}
		});
		const run = () =>
			verify({
				request: new Request('http://localhost/api/auth/passkey/sign-in/verify', {
					method: 'POST',
					body: JSON.stringify({ challengeId, credential: credential() })
				}),
				locals: { supabase },
				getClientAddress: () => '198.51.100.1'
			} as unknown as Parameters<typeof verify>[0]);
		return { run, issued, revoked, held, before };
	}

	it('leaves the browser holding a session when nothing fails', async () => {
		const attempt = await signInWithCookies();
		expect((await attempt.run()).status).toBe(200);
		expect(attempt.held()).not.toBe('');
		expect(attempt.revoked).toEqual([]);
	});

	it.each([
		['the session cannot be saved', false],
		['the session cannot be saved over an earlier one', true]
	])('ends the new session and nothing else when %s', async (_, earlier) => {
		const attempt = await signInWithCookies({ providerDown: true, earlier });
		expect((await attempt.run()).status).toBe(503);
		expect(attempt.revoked).toEqual([attempt.issued]);
		expect(attempt.held()).toBe(attempt.before);
	});

	it('ends the session and clears its cookies when the audit write throws after they were written', async () => {
		audit.mockRejectedValue(new Error('Audit log write failed'));
		const attempt = await signInWithCookies();
		await expect(attempt.run()).rejects.toThrow('Audit log write failed');
		expect(attempt.revoked).toEqual([attempt.issued]);
		expect(attempt.held()).toBe('');
	});

	it('ends an incomplete session that still carries a token', async () => {
		provider.auth.passkey.verifyAuthentication.mockResolvedValue({
			data: { session: { ...session, refresh_token: '' }, user: { id: userId } },
			error: null
		});
		const { response, setSession } = await signIn();
		expect(response.status).toBe(503);
		expect(setSession).not.toHaveBeenCalled();
		expect(provider.auth.admin.signOut).toHaveBeenCalledWith('synthetic-access', 'local');
	});

	it('ends the session when a check throws', async () => {
		provider.auth.mfa.getAuthenticatorAssuranceLevel.mockRejectedValue(new Error('synthetic'));
		await expect(signIn()).rejects.toThrow('synthetic');
		expect(provider.auth.admin.signOut).toHaveBeenCalledWith('synthetic-access', 'local');
	});
});
