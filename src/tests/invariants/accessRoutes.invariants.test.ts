import { globSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';

const { admission, calls, requireActiveOrganization } = vi.hoisted(() => {
	const calls: string[] = [];
	const admitted = {
		status: 'admitted',
		actor: { userId: 'u-1' },
		mfaPending: false,
		hasTwoFactor: false,
		authFlow: null
	};
	return {
		admission: { admitted, current: admitted as Record<string, unknown> },
		calls,
		requireActiveOrganization: vi.fn(async (_locals: unknown, orgId: string) => {
			calls.push(`admit:${orgId}`);
			return { id: orgId };
		})
	};
});
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({}) }));
vi.mock('$env/static/public', () => ({
	PUBLIC_SUPABASE_URL: 'http://access.invalid',
	PUBLIC_SUPABASE_ANON_KEY: 'synthetic-key'
}));
vi.mock('$lib/server/env', () => ({ validateEnv: () => {} }));
vi.mock('$lib/audit/index.server', () => ({ auditLog: vi.fn() }));
vi.mock('$features/identity/contracts', () => ({ signInPathFor: () => '/auth/login' }));
vi.mock('$features/identity/index.server', () => ({
	createAuthCookieWriter: () => ({ setAll: () => {}, markResponseGenerated: () => {} }),
	readIdentitySession: async () => ({ status: 'ok', session: null, user: null }),
	readIdentityAdmission: async () => admission.current
}));
vi.mock('$features/organization/index.server', () => ({ requireActiveOrganization }));
vi.mock('$lib/server/adapters/errorCapture.server', () => ({
	captureHandle: ({ event, resolve }: { event: RequestEvent; resolve: (e: RequestEvent) => Promise<Response> }) =>
		resolve(event),
	handleServerError: () => {}
}));

const { handle } = await import('../../hooks.server');

// Request keeps non-standard casing such as 'patch' (only DELETE/GET/HEAD/OPTIONS/POST/PUT are normalized).
const ROUTE_IDS = [
	...new Set(
		globSync('src/routes/**/+{page.svelte,page.server.ts,page.ts,server.ts}').map(
			(file) => `/${file.split(/[\\/]/).slice(2, -1).join('/')}`.replace(/^\/$/, '/') || '/'
		)
	)
].sort();
const METHODS = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'patch'];
const ORG_ROUTE = '/org/[orgId]';
let clientNumber = 0;

function event(routeId: string, method: string, ip = `10.0.${clientNumber >> 8}.${clientNumber++ & 255}`) {
	const pathname = routeId.replace(/\/\([^)]+\)/g, '').replace(/\[[^\]]+\]/g, 'alpha') || '/';
	const url = new URL(`http://access.invalid${pathname}`);
	return {
		url,
		route: { id: routeId },
		params: routeId.startsWith(ORG_ROUTE) ? { orgId: 'alpha' } : {},
		request: new Request(url, { method }),
		locals: {},
		cookies: { getAll: () => [], set: () => {} },
		isDataRequest: false,
		getClientAddress: () => ip
	} as unknown as RequestEvent;
}

afterEach(() => {
	admission.current = admission.admitted;
	calls.length = 0;
	requireActiveOrganization.mockClear();
});

const SECURITY_HEADERS = [
	'X-Frame-Options',
	'X-Content-Type-Options',
	'Referrer-Policy',
	'Permissions-Policy',
	'Strict-Transport-Security',
	'X-DNS-Prefetch-Control'
];
const missingSecurityHeaders = (response: Response) =>
	SECURITY_HEADERS.filter((header) => !response.headers.get(header));

describe('access route invariants', () => {
	it('PROVEN by exhaustion: every write to an organization route and every organization API request is admitted before it resolves', async () => {
		expect(ROUTE_IDS).toContain('/org/[orgId]/api/personnel');
		for (const routeId of ROUTE_IDS)
			for (const method of METHODS) {
				calls.length = 0;
				const resolve = vi.fn(async () => {
					calls.push('resolve');
					return new Response('ok');
				});
				await handle({ event: event(routeId, method), resolve });
				const orgRoute = routeId === ORG_ROUTE || routeId.startsWith(`${ORG_ROUTE}/`);
				const write = !['GET', 'HEAD', 'OPTIONS'].includes(method);
				const api = routeId.startsWith(`${ORG_ROUTE}/api/`);
				if (orgRoute && (write || api)) {
					if (calls.join(',') !== 'admit:alpha,resolve') expect.fail(`${method} ${routeId} resolved without admission`);
				} else {
					expect(calls.at(-1)).toBe('resolve');
				}
			}
	});

	it('PROVEN by exhaustion: a rate-limited request never resolves, and both its 200 and its 429 responses carry the security headers', async () => {
		const resolve = vi.fn(async () => new Response('ok'));
		const statuses: number[] = [];
		for (let n = 0; n <= 10; n++) {
			const response = await handle({ event: event('/auth/login', 'POST', '192.0.2.77'), resolve });
			statuses.push(response.status);
			expect(missingSecurityHeaders(response)).toEqual([]);
			expect(response.headers.get('X-Frame-Options')).toBe('DENY');
		}
		expect(statuses).toEqual([...Array(10).fill(200), 429]);
		expect(resolve).toHaveBeenCalledTimes(10);
	});

	describe('counterexamples', () => {
		it('ACC-28: an identity-admission 303 redirect or error is returned through the header loop, so it carries the security headers', async () => {
			const resolve = vi.fn(async () => new Response('ok'));
			admission.current = { status: 'redirect', code: 303, location: '/auth/login' };
			const redirected = await handle({ event: event('/auth/login', 'GET', '192.0.2.81'), resolve });
			expect(redirected.status).toBe(303);
			expect(redirected.headers.get('location')).toBe('/auth/login');
			expect(missingSecurityHeaders(redirected)).toEqual([]);
			admission.current = { status: 'unavailable', code: 503, message: 'down' };
			const unavailable = await handle({ event: event('/auth/login', 'GET', '192.0.2.82'), resolve });
			expect(unavailable.status).toBe(503);
			expect(missingSecurityHeaders(unavailable)).toEqual([]);
			admission.current = { status: 'redirect', code: 302, location: '/auth/login' };
			const returned = await handle({ event: event('/auth/login', 'GET', '192.0.2.83'), resolve });
			expect(returned.status).toBe(302);
			expect(missingSecurityHeaders(returned)).toEqual([]);
			expect(resolve).not.toHaveBeenCalled();
		});
	});
});
