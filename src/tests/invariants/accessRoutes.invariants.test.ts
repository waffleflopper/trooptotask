import { globSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';

const { calls, requireActiveOrganization } = vi.hoisted(() => {
	const calls: string[] = [];
	return {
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
	readIdentityAdmission: async () => ({
		status: 'admitted',
		actor: { userId: 'u-1' },
		mfaPending: false,
		hasTwoFactor: false,
		authFlow: null
	})
}));
vi.mock('$features/organization/index.server', () => ({ requireActiveOrganization }));
vi.mock('$lib/server/adapters/errorCapture.server', () => ({
	captureHandle: ({ event, resolve }: { event: RequestEvent; resolve: (e: RequestEvent) => Promise<Response> }) =>
		resolve(event),
	handleServerError: () => {}
}));

const { handle } = await import('../../hooks.server');

// Domain: every route id in src/routes (as SvelteKit derives it from the directory) x these methods.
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
	calls.length = 0;
	requireActiveOrganization.mockClear();
});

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

	it('PROVEN by exhaustion: a rate-limited request never resolves and every response carries the security headers', async () => {
		const resolve = vi.fn(async () => new Response('ok'));
		const statuses: number[] = [];
		for (let n = 0; n <= 10; n++) {
			const response = await handle({ event: event('/auth/login', 'POST', '192.0.2.77'), resolve });
			statuses.push(response.status);
			expect(response.headers.get('X-Frame-Options')).toBe('DENY');
			expect(response.headers.get('Strict-Transport-Security')).toContain('max-age=');
			expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		}
		expect(statuses).toEqual([...Array(10).fill(200), 429]);
		expect(resolve).toHaveBeenCalledTimes(10);
	});
});
