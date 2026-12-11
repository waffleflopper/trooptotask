import { createServerClient } from '@supabase/ssr';
import type { Handle } from '@sveltejs/kit/hooks';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../hooks.server';

vi.mock('$env/static/public', () => ({
	PUBLIC_SUPABASE_URL: 'https://refresh.invalid',
	PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon'
}));
vi.mock('$lib/server/env', () => ({ validateEnv: () => {} }));

const NOW = new Date('2026-10-18T12:00:00Z');
const USER_ID = '00000000-0000-4000-8000-000000000001';
const PROVIDER_SESSION_ID = '00000000-0000-4000-8000-0000000000aa';
const REFRESH_MARGIN_SECONDS = 90;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function accessToken(label: string, expiresAt: number): string {
	return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
		sub: USER_ID,
		session_id: PROVIDER_SESSION_ID,
		amr: [{ method: 'password' }],
		aud: 'authenticated',
		aal: 'aal1',
		label,
		iat: Math.floor(NOW.getTime() / 1000),
		exp: expiresAt
	})}.${encode('synthetic-signature')}`;
}

const user = {
	id: USER_ID,
	aud: 'authenticated',
	email: 'synthetic@example.test',
	app_metadata: {},
	user_metadata: {}
};

async function createProvider(initialTokenLifetimeSeconds: number, { tokenEndpointDown = false } = {}) {
	const jar = new Map<string, string>();
	const nowSeconds = () => Math.floor(Date.now() / 1000);
	const refreshTokens = new Set(['refresh-0']);
	const refreshCalls: string[] = [];
	const bearersByPath: [string, string | null][] = [];
	let rotations = 0;

	vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		bearersByPath.push([url.pathname, request.headers.get('authorization')]);
		if (url.pathname === '/auth/v1/user') return Response.json(user);
		if (url.pathname === '/rest/v1/rpc/get_current_session_started_at') return Response.json(new Date().toISOString());
		if (url.pathname === '/rest/v1/personnel') return Response.json([]);
		if (url.pathname === '/auth/v1/token') {
			const { refresh_token: presented } = (await request.json()) as { refresh_token: string };
			refreshCalls.push(presented);
			if (tokenEndpointDown) {
				// auth-js retries a 503 within a 30 s budget; moving the clock past it ends the retries.
				vi.setSystemTime(Date.now() + 31_000);
				return Response.json({ message: 'Provider unavailable' }, { status: 503 });
			}
			if (!refreshTokens.delete(presented))
				return Response.json({ code: 'refresh_token_already_used', message: 'Already used' }, { status: 400 });
			rotations += 1;
			refreshTokens.add(`refresh-${rotations}`);
			const expiresAt = nowSeconds() + 3600;
			return Response.json({
				access_token: accessToken(`rotated-${rotations}`, expiresAt),
				refresh_token: `refresh-${rotations}`,
				expires_in: 3600,
				expires_at: expiresAt,
				token_type: 'bearer',
				user
			});
		}
		throw new Error(`Unexpected provider request: ${url.pathname}`);
	});

	const getAll = () => [...jar].map(([name, value]) => ({ name, value }));
	const setup = createServerClient('https://refresh.invalid', 'synthetic-anon', {
		cookies: {
			encode: 'tokens-only',
			getAll,
			setAll: (values) => values.forEach(({ name, value }) => jar.set(name, value))
		}
	});
	const initial = await setup.auth.setSession({
		access_token: accessToken('initial', nowSeconds() + initialTokenLifetimeSeconds),
		refresh_token: 'refresh-0'
	});
	expect(initial.error).toBeNull();
	bearersByPath.length = 0;

	let generated = false;
	const cookieSets: string[] = [];
	const request = () => {
		generated = false;
		return {
			url: new URL('https://app.invalid/api/auth/mfa/status'),
			request: new Request('https://app.invalid/api/auth/mfa/status', { method: 'GET' }),
			locals: {},
			getClientAddress: () => `synthetic-refresh-${Math.random()}`,
			cookies: {
				getAll,
				get: (name: string) => jar.get(name),
				set: (name: string, value: string) => {
					if (generated) throw new Error('Cannot use `cookies.set(...)` after the response has been generated');
					cookieSets.push(name);
					jar.set(name, value);
				},
				delete: (name: string) => jar.delete(name)
			}
		} as unknown as Parameters<Handle>[0]['event'];
	};
	const resolve = async () => {
		generated = true;
		return new Response('streaming');
	};
	return { request, resolve, refreshCalls, bearersByPath, cookieSets, rotations: () => rotations };
}

describe('provider session refresh around the response', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(NOW);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('leaves a fresh session alone', async () => {
		const provider = await createProvider(3600);
		const event = provider.request();

		const response = await handle({ event, resolve: provider.resolve });

		expect(await response.text()).toBe('streaming');
		expect(provider.refreshCalls).toEqual([]);
		expect(provider.cookieSets).toEqual([]);
	});

	it('refreshes a session that would reach the refresh margin during a stream before the response is generated', async () => {
		const provider = await createProvider(REFRESH_MARGIN_SECONDS + 200);
		const first = provider.request();

		await handle({ event: first, resolve: provider.resolve });

		expect(provider.refreshCalls).toEqual(['refresh-0']);
		expect(provider.cookieSets).toEqual(['sb-refresh-auth-token']);
		expect(first.locals.session?.refresh_token).toBe('refresh-1');
		expect(first.locals.user?.id).toBe(USER_ID);

		const second = provider.request();
		await handle({ event: second, resolve: provider.resolve });

		expect(provider.refreshCalls).toEqual(['refresh-0']);
		expect(second.locals.session?.refresh_token).toBe('refresh-1');
		expect(second.locals.user?.id).toBe(USER_ID);
	});

	it('keeps the still-valid session when the early refresh fails at the provider', async () => {
		const provider = await createProvider(REFRESH_MARGIN_SECONDS + 200, { tokenEndpointDown: true });
		const event = provider.request();

		const response = await handle({ event, resolve: provider.resolve });

		expect(await response.text()).toBe('streaming');
		expect(provider.refreshCalls).toEqual(['refresh-0']);
		expect(provider.cookieSets).toEqual([]);
		expect(event.locals.session?.refresh_token).toBe('refresh-0');
		expect(event.locals.user?.id).toBe(USER_ID);
	});

	it('survives a refresh that the provider client makes after the response is generated', async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		try {
			const provider = await createProvider(3600);
			const event = provider.request();
			await handle({ event, resolve: provider.resolve });
			expect(provider.refreshCalls).toEqual([]);

			vi.setSystemTime(new Date(NOW.getTime() + (3600 - REFRESH_MARGIN_SECONDS + 10) * 1000));
			const streamed = await event.locals.supabase.from('personnel').select('id');
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(streamed.error).toBeNull();
			expect(streamed.data).toEqual([]);
			expect(provider.refreshCalls).toEqual(['refresh-0']);
			expect(provider.bearersByPath.at(-1)?.[0]).toBe('/rest/v1/personnel');
			expect(provider.bearersByPath.at(-1)?.[1]).toMatch(/^Bearer .+/);
			expect(provider.cookieSets).toEqual([]);
			expect(warn).toHaveBeenCalledExactlyOnceWith('[auth-session]', {
				event: 'cookies_dropped_after_response',
				count: 1
			});
			expect(unhandled).toEqual([]);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
	});
});

type Read = 'user' | 'lifetime' | 'suspension';
type Outcomes = {
	user: 'verified' | 'mismatched' | 'revoked' | 'rejected';
	lifetime: 'active' | 'expired' | 'unavailable';
	suspension: 'clear' | 'suspended' | 'unavailable';
};

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
const unavailable = () => Response.json({ message: 'Synthetic outage' }, { status: 503 });
const responses: { [R in Read]: Record<Outcomes[R], () => Response> } = {
	user: {
		verified: () => Response.json(user),
		mismatched: () => Response.json({ ...user, id: '00000000-0000-4000-8000-000000000002' }),
		revoked: () => Response.json({ code: 'session_not_found', message: 'Session not found' }, { status: 403 }),
		rejected: () => Response.json({ code: 'bad_jwt', message: 'Invalid JWT' }, { status: 401 })
	},
	lifetime: { active: () => Response.json(hoursAgo(1)), expired: () => Response.json(hoursAgo(25)), unavailable },
	suspension: { clear: () => Response.json(false), suspended: () => Response.json(true), unavailable }
};

const signedOut = { status: 303, location: '/auth/login' };
function serialOutcome({ user, lifetime, suspension }: Outcomes) {
	if (user !== 'verified') return signedOut;
	if (lifetime === 'unavailable') return { status: 503, location: null };
	if (lifetime === 'expired') return signedOut;
	if (suspension === 'unavailable') return { status: 500, location: null };
	if (suspension === 'suspended') return { status: 302, location: '/suspended' };
	return { status: 200, location: null };
}

const permutations = <T>(items: T[]): T[][] =>
	items.length <= 1
		? [items]
		: items.flatMap((item, i) => permutations(items.toSpliced(i, 1)).map((rest) => [item, ...rest]));

const combinations = (Object.keys(responses.user) as Outcomes['user'][]).flatMap((user) =>
	(Object.keys(responses.lifetime) as Outcomes['lifetime'][]).flatMap((lifetime) =>
		(Object.keys(responses.suspension) as Outcomes['suspension'][]).map((suspension) => ({
			user,
			lifetime,
			suspension
		}))
	)
);

const lockStarvationTimeoutMs = 1000;

describe('identity reads after an asymmetric token is verified', () => {
	let accessToken: string;
	let jwk: JsonWebKey;
	beforeAll(async () => {
		const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
		jwk = {
			...(await crypto.subtle.exportKey('jwk', keys.publicKey)),
			kid: 'synthetic-key',
			alg: 'ES256'
		} as JsonWebKey;
		const now = Math.floor(Date.now() / 1000);
		const signingInput = `${encode({ alg: 'ES256', typ: 'JWT', kid: 'synthetic-key' })}.${encode({
			sub: USER_ID,
			session_id: PROVIDER_SESSION_ID,
			amr: [{ method: 'password' }],
			aud: 'authenticated',
			aal: 'aal1',
			iat: now,
			exp: now + 3600
		})}`;
		const signature = await crypto.subtle.sign(
			{ name: 'ECDSA', hash: 'SHA-256' },
			keys.privateKey,
			new TextEncoder().encode(signingInput)
		);
		accessToken = `${signingInput}.${Buffer.from(signature).toString('base64url')}`;
	});
	afterEach(() => vi.unstubAllGlobals());

	async function signedInRequest(path: string) {
		const held = new Map<Read, (response: Response) => void>();
		const revoked: string[] = [];
		let holding = false;
		let arrived = () => {};
		const hold = (read: Read) =>
			holding
				? new Promise<Response>((release) => {
						held.set(read, release);
						arrived();
					})
				: null;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			const { pathname } = new URL(new Request(input, init).url);
			if (pathname === '/auth/v1/.well-known/jwks.json') return Response.json({ keys: [jwk] });
			if (pathname === '/auth/v1/user') return hold('user') ?? Response.json(user);
			if (pathname === '/rest/v1/rpc/get_current_session_started_at') return hold('lifetime');
			if (pathname === '/rest/v1/rpc/is_user_suspended') return hold('suspension');
			if (pathname === '/auth/v1/logout') {
				revoked.push(USER_ID);
				return new Response(null, { status: 204 });
			}
			throw new Error(`Unexpected provider request: ${pathname}`);
		});

		const jar = new Map<string, string>();
		const getAll = () => [...jar].map(([name, value]) => ({ name, value }));
		const setup = createServerClient('https://refresh.invalid', 'synthetic-anon', {
			cookies: {
				encode: 'tokens-only',
				getAll,
				setAll: (values) => values.forEach(({ name, value }) => jar.set(name, value))
			}
		});
		expect(
			(await setup.auth.setSession({ access_token: accessToken, refresh_token: 'synthetic-refresh' })).error
		).toBeNull();
		holding = true;

		const event = {
			url: new URL(`https://app.invalid${path}`),
			request: new Request(`https://app.invalid${path}`, { method: 'POST' }),
			locals: {},
			getClientAddress: () => `synthetic-reads-${Math.random()}`,
			cookies: {
				getAll,
				get: (name: string) => jar.get(name),
				set: (name: string, value: string) => jar.set(name, value),
				delete: (name: string) => jar.delete(name)
			}
		} as unknown as Parameters<Handle>[0]['event'];
		const resolve = vi.fn(async () => new Response('dispatched'));
		const outcome = Promise.resolve(handle({ event, resolve })).then(
			(response) => ({ status: response.status, location: response.headers.get('location') }),
			(error: { status: number }) => ({ status: error.status, location: null })
		);
		const started = (count: number) =>
			new Promise<Read[]>((done) => {
				const report = () => done([...held.keys()].sort());
				const timer = setTimeout(report, lockStarvationTimeoutMs);
				arrived = () => {
					if (held.size < count) return;
					clearTimeout(timer);
					report();
				};
				arrived();
			});
		return { held, started, revoked, resolve, outcome };
	}

	it.each(combinations)(
		'starts all three reads together and settles user $user, lifetime $lifetime, suspension $suspension as the serial order does',
		async (outcomes) => {
			for (const order of permutations<Read>(['user', 'lifetime', 'suspension'])) {
				const { held, started, revoked, resolve, outcome } = await signedInRequest('/dashboard');
				expect(await started(3)).toEqual(['lifetime', 'suspension', 'user']);
				for (const read of order) {
					expect(resolve).not.toHaveBeenCalled();
					held.get(read)!((responses[read] as Record<string, () => Response>)[outcomes[read]]());
					await new Promise((settle) => setTimeout(settle, 0));
				}

				const expected = serialOutcome(outcomes);
				expect(await outcome, `released ${order.join(', ')}`).toEqual(expected);
				expect(resolve).toHaveBeenCalledTimes(expected.status === 200 ? 1 : 0);
				expect(revoked).toEqual(outcomes.user === 'verified' && outcomes.lifetime === 'expired' ? [USER_ID] : []);
			}
		}
	);

	it.each([
		{ path: '/auth/logout', reads: ['user'] },
		{ path: '/api/auth/mfa/status', reads: ['lifetime', 'user'] },
		{ path: '/api/auth/mfa/enroll', reads: ['lifetime', 'suspension', 'user'] }
	])('starts only the reads $path checks', async ({ path, reads }) => {
		const { held, started, resolve, outcome } = await signedInRequest(path);
		await started(reads.length);
		await new Promise((settle) => setTimeout(settle, 0));
		expect([...held.keys()].sort()).toEqual(reads);
		held.get('user')!(responses.user.verified());
		held.get('lifetime')?.(responses.lifetime.active());
		held.get('suspension')?.(responses.suspension.clear());
		expect(await outcome).toEqual({ status: 200, location: null });
		expect(resolve).toHaveBeenCalledOnce();
	});
});
