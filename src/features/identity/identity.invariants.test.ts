import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeAuthNextPath, signInPathFor } from '$features/identity/redirects';
import { buildSensitiveActionStepUpUrl } from '$features/identity/sensitiveActionStepUp';
import { getAuthConfirmState } from '$features/identity/authConfirm.server';
import {
	getAuthenticatedRedirectPath,
	isMfaStepUpRequired,
	isPublicPageSignedIn,
	shouldRedirectIncompleteAuthSession
} from '$features/identity/mfaGate.server';
import { isPublicRoute } from '$features/identity/publicRoutes.server';
import { makePublicAppUrl } from '$features/identity/publicAppOrigin.server';
import { PASSWORD_MAX_LENGTH, validatePassword } from '$features/identity/passwordPolicy';
import { classifyAccessRequestSetupState } from '$features/identity/accessRequestSetupState.server';
import { revokedSetupLinkStatus } from '$features/identity/accountSetupLinks.server';
import type {
	AccessRequestAuthEmailOutbox,
	AccessRequestSetupLink,
	AccessRequestSetupState,
	AccessRequestStatus,
	AccountSetupLinkRevocationReason,
	PendingAuthFlow
} from '$features/identity/contracts';

const APP_ORIGIN = 'https://app.trooptotask.test';
const NOW = new Date('2026-08-04T12:00:00.000Z');
const PAST = '2026-08-01T12:00:00.000Z';
const FUTURE = '2026-08-10T12:00:00.000Z';

// Characters that URL parsers treat specially: separators, escapes, whitespace they strip, and slash look-alikes.
const urlChar = fc.constantFrom(
	'/',
	'\\',
	'\t',
	'\n',
	'\r',
	' ',
	'.',
	'%',
	'2',
	'F',
	'5',
	'C',
	'@',
	':',
	'?',
	'#',
	'a',
	' ',
	'　',
	'／',
	'∕'
);
const slashLedValue = fc.array(urlChar, { maxLength: 12 }).map((chars) => `/${chars.join('')}`);
// Dot segments and their escapes collapse during URL parsing, so '/.//evil.example' parses to the path '//evil.example'.
const dotSegmentValue = fc
	.array(fc.constantFrom('.', '..', '%2e', '%2E', '%2e%2e', '', 'evil.example', 'a', '\t', '?', '#'), { maxLength: 6 })
	.map((segments) => `/${segments.join('/')}`);
const anyNextValue = fc.oneof(slashLedValue, dotSegmentValue, fc.string(), fc.webUrl(), fc.constant('//evil.example'));

const SETUP_STATES: readonly AccessRequestSetupState[] = [
	'rescinded',
	'not_sent',
	'delivery_failed',
	'delivery_pending',
	'claimed',
	'pending',
	'expired',
	'replaced',
	'failed',
	'completed'
];
const REQUEST_STATUSES: readonly AccessRequestStatus[] = ['pending', 'approved', 'rejected', 'rescinded'];
const REVOCATION_REASONS: readonly (AccountSetupLinkRevocationReason | null)[] = [
	null,
	'manual',
	'replaced',
	'cleanup'
];

function setupLink(overrides: Partial<AccessRequestSetupLink> = {}): AccessRequestSetupLink {
	return {
		id: 'link-1',
		created_at: '2026-07-20T12:00:00.000Z',
		expires_at: FUTURE,
		claimed_at: null,
		failed_at: null,
		failure_reason: null,
		used_at: null,
		revoked_at: null,
		revocation_reason: null,
		...overrides
	};
}

function delivery(status: AccessRequestAuthEmailOutbox['status']): AccessRequestAuthEmailOutbox {
	return {
		id: 'outbox-1',
		setup_link_id: 'link-1',
		status,
		attempt_count: 1,
		last_error: null,
		created_at: '2026-07-20T12:00:00.000Z',
		updated_at: '2026-07-20T12:00:00.000Z',
		sent_at: status === 'sent' ? '2026-07-20T12:00:00.000Z' : null
	};
}

function* every<T>(...axes: readonly (readonly T[])[]): Generator<T[]> {
	if (axes.length === 0) {
		yield [];
		return;
	}
	const [head, ...rest] = axes;
	for (const value of head) for (const tail of every(...rest)) yield [value, ...tail];
}

describe('identity invariants', () => {
	afterEach(() => vi.unstubAllEnvs());

	// redirects.ts:19 feeds every post-login redirect: auth/login, auth/mfa-setup, auth/mfa-verify.
	it('a sanitized next path resolves on the current origin and sanitizes to itself', () => {
		fc.assert(
			fc.property(anyNextValue, (value) => {
				const path = sanitizeAuthNextPath(value);
				if (path === null) return;
				expect(path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')).toBe(true);
				expect(new URL(path, APP_ORIGIN).origin).toBe(APP_ORIGIN);
				expect(sanitizeAuthNextPath(path)).toBe(path);
			}),
			{ numRuns: 20_000 }
		);
	});

	// redirects.ts:3 builds the sign-in redirect from the request the auth guard bounced.
	it('signInPathFor only carries next for HTML page visits, and that next survives sanitizing unchanged', () => {
		const request = fc.record({
			path: slashLedValue,
			method: fc.constantFrom('GET', 'POST', 'DELETE'),
			accept: fc.constantFrom(null, 'text/html', 'application/json', '*/*'),
			isDataRequest: fc.boolean()
		});
		fc.assert(
			fc.property(request, ({ path, method, accept, isDataRequest }) => {
				const url = new URL(`${APP_ORIGIN}${path}`);
				const signIn = new URL(signInPathFor({ url, method, accept, isDataRequest }), APP_ORIGIN);
				expect(signIn.origin).toBe(APP_ORIGIN);
				expect(signIn.pathname).toBe('/auth/login');
				const next = signIn.searchParams.get('next');
				if (next === null) return;
				expect(method === 'GET' && !isDataRequest && accept === 'text/html').toBe(true);
				expect(sanitizeAuthNextPath(next)).toBe(next);
			}),
			{ numRuns: 5_000 }
		);
	});

	// sensitiveActionStepUp.ts:17 picks the path from STEP_UP_PATHS or falls back to /auth/login, so every
	// destination is new URL(<fixed absolute path>, origin), which keeps the origin. The property covers the guard.
	it('PROVEN: the step-up URL stays on the current origin and only targets a step-up page', () => {
		const stepUpPages = new Set(['/auth/login', '/auth/mfa-verify', '/auth/mfa-setup']);
		const payloadPath = fc.oneof(
			fc.constantFrom(...stepUpPages, '//evil.example/x', 'https://evil.example', '/auth/login/../x', undefined, 7),
			fc.string(),
			slashLedValue
		);
		fc.assert(
			fc.property(payloadPath, slashLedValue, (stepUpPath, here) => {
				const location = new URL(`${APP_ORIGIN}${here}`);
				const url = new URL(buildSensitiveActionStepUpUrl({ requiresStepUp: true, stepUpPath }, location));
				expect(url.origin).toBe(APP_ORIGIN);
				expect(stepUpPages.has(url.pathname)).toBe(true);
			}),
			{ numRuns: 5_000 }
		);
	});

	// authConfirm.server.ts:84 accepts next only from a literal per-type list of same-origin paths.
	it('PROVEN: an auth-confirm link is valid only when next is on its type allow-list', () => {
		const allowed: Record<string, readonly string[]> = {
			email: ['/org/new', '/dashboard'],
			invite: ['/auth/accept-invite'],
			recovery: ['/auth/reset-password'],
			signup: ['/org/new', '/dashboard']
		};
		const nexts = [...new Set(Object.values(allowed).flat()), '//evil.example', 'https://evil.example', '/admin', ''];
		for (const [type, next] of every<string>([...Object.keys(allowed), 'magiclink', 'email_change'], nexts)) {
			const state = getAuthConfirmState({ tokenHash: 'hash', type, next });
			expect(state.status === 'valid').toBe((allowed[type] ?? []).includes(next));
		}
		fc.assert(
			fc.property(fc.constantFrom(...Object.keys(allowed)), anyNextValue, (type, next) => {
				const state = getAuthConfirmState({ tokenHash: 'hash', type, next });
				if (state.status === 'valid') expect(allowed[type]).toContain(state.next);
			})
		);
	});

	// publicAppOrigin.server.ts:58 picks the origin of every emailed link (invitations, setup, recovery). The inbound
	// origin comes from the request Host, which a caller controls, so it may only be used when it is local or allowlisted.
	it('an emailed link uses the configured origin, else only a local or allowlisted inbound origin', () => {
		const ORIGIN_VARIABLES = [
			'APP_PUBLIC_ORIGIN',
			'PUBLIC_APP_ORIGIN',
			'PUBLIC_SITE_URL',
			'APP_PUBLIC_ORIGIN_ALLOWLIST'
		];
		const inbound = fc.oneof(
			fc.webUrl({ validSchemes: ['https', 'http'] }),
			fc.constantFrom('http://localhost:5173', 'http://127.0.0.1', 'https://evil.example', 'https://ally.example')
		);
		fc.assert(
			fc.property(inbound, fc.boolean(), fc.boolean(), (inboundOrigin, official, allowlisted) => {
				for (const name of ORIGIN_VARIABLES) vi.stubEnv(name, '');
				if (official) vi.stubEnv('APP_PUBLIC_ORIGIN', APP_ORIGIN);
				if (allowlisted) vi.stubEnv('APP_PUBLIC_ORIGIN_ALLOWLIST', 'https://ally.example');
				let link: URL;
				try {
					link = new URL(makePublicAppUrl('/auth/setup-account', { inboundOrigin }));
				} catch {
					return;
				}
				if (official) expect(link.origin).toBe(APP_ORIGIN);
				else
					expect(
						['localhost', '127.0.0.1', '[::1]'].includes(link.hostname) ||
							(allowlisted && link.origin === 'https://ally.example')
					).toBe(true);
			}),
			{ numRuns: 2_000 }
		);
	});

	// mfaGate.server.ts:201 is the hook's gate for half-finished sessions (MFA pending, recovery, invite).
	it('a pending recovery or invite session stays inside its route list, and an MFA-pending one inside public routes', () => {
		const flowRoutes: Record<'recovery' | 'invite', readonly string[]> = {
			recovery: [
				'/auth/reset-password',
				'/api/auth/mfa/status',
				'/api/auth/mfa/verify',
				'/api/auth/update-password',
				'/auth/logout'
			],
			invite: [
				'/api/auth/mfa/status',
				'/api/auth/mfa/verify',
				'/auth/accept-invite',
				'/api/auth/update-password',
				'/api/auth/finalize-invite',
				'/auth/logout'
			]
		};
		const segment = fc.constantFrom('auth', 'api', 'org', 'admin', 'reset-password', 'logout', 'x', '', 'mfa');
		const path = fc.oneof(
			fc.array(segment, { maxLength: 4 }).map((parts) => `/${parts.join('/')}`),
			fc
				.tuple(fc.constantFrom(...flowRoutes.recovery, ...flowRoutes.invite), fc.constantFrom('', '/', 'x', '/x', '-x'))
				.map(([route, tail]) => route + tail)
		);
		const flow = fc.constantFrom<PendingAuthFlow>(null, 'recovery', 'invite');
		fc.assert(
			fc.property(path, flow, fc.boolean(), (pathname, authFlow, mfaPending) => {
				const redirected = shouldRedirectIncompleteAuthSession(pathname, true, mfaPending, authFlow);
				expect(shouldRedirectIncompleteAuthSession(pathname, false, mfaPending, authFlow)).toBe(false);
				if (authFlow) {
					const inside = flowRoutes[authFlow].some((route) => pathname === route || pathname.startsWith(`${route}/`));
					expect(redirected).toBe(!inside);
				} else if (mfaPending && !redirected) {
					expect(isPublicRoute(pathname)).toBe(true);
				}
			}),
			{ numRuns: 5_000 }
		);
	});

	// mfaGate.server.ts:90-199: the finite decisions the hooks make for a signed-in user.
	it('PROVEN by exhaustion: an MFA-pending or mid-flow session is never treated as signed in or sent to the dashboard', () => {
		const levels = [null, undefined, 'aal1', 'aal2', 'aal3'];
		for (const [currentLevel, nextLevel] of every(levels, levels)) {
			expect(isMfaStepUpRequired({ currentLevel, nextLevel })).toBe(currentLevel === 'aal1' && nextLevel === 'aal2');
		}
		for (const [authFlow, mfaPending] of every<PendingAuthFlow | boolean>(
			[null, 'recovery', 'invite'],
			[true, false]
		)) {
			const flow = authFlow as PendingAuthFlow;
			const pending = mfaPending as boolean;
			const destination = getAuthenticatedRedirectPath(flow, pending);
			if (flow || pending) {
				expect(destination).not.toBe('/dashboard');
				expect(isPublicPageSignedIn({ id: 'user-1' }, pending, flow)).toBe(false);
			}
		}
	});

	// accessRequestSetupState.server.ts:43 classifies every access request's setup progress for platform admin
	// and the organization Waiting on them list. The domain is every field it reads: request status, completion,
	// each link timestamp present or absent, expiry before or after now, and each delivery status.
	it('PROVEN by exhaustion: completed absorbs every other fact, rescinded absorbs all but completed, and the result is a known state', () => {
		const present = [false, true];
		let cases = 0;
		for (const [status, completed, hasLink, used, failed, claimed, revoked, expired, deliveryStatus] of every<unknown>(
			REQUEST_STATUSES,
			present,
			present,
			present,
			present,
			present,
			present,
			present,
			[null, 'pending', 'sent', 'failed']
		)) {
			cases++;
			const latestLink = hasLink
				? setupLink({
						used_at: used ? PAST : null,
						failed_at: failed ? PAST : null,
						claimed_at: claimed ? PAST : null,
						revoked_at: revoked ? PAST : null,
						expires_at: expired ? PAST : FUTURE
					})
				: null;
			const state = classifyAccessRequestSetupState({
				status: status as AccessRequestStatus,
				setupCompletedAt: completed ? PAST : null,
				latestLink,
				latestDelivery: deliveryStatus ? delivery(deliveryStatus as AccessRequestAuthEmailOutbox['status']) : null,
				now: NOW
			});
			expect(SETUP_STATES).toContain(state);
			const isCompleted = completed || (hasLink && used);
			expect(state === 'completed').toBe(Boolean(isCompleted));
			if (!isCompleted) expect(state === 'rescinded').toBe(status === 'rescinded');
		}
		expect(cases).toBe(4 * 2 ** 7 * 4);
	});

	describe('counterexamples', () => {
		// passwordPolicy.ts:11 measures UTF-16 code units. Supabase Auth hashes with bcrypt, which takes at most 72
		// bytes, so PASSWORD_MAX_LENGTH = 72 only matches it for ASCII. Reachable from every password form.
		it('validatePassword accepts a 72-character password that is 141 UTF-8 bytes, past the 72-byte bcrypt limit', () => {
			const password = `Aa1${'é'.repeat(69)}`;
			expect(password.length).toBe(PASSWORD_MAX_LENGTH);
			expect(new TextEncoder().encode(password).length).toBe(141);
			expect(validatePassword(password)).toBeNull();
		});

		// accountSetupLinks.server.ts:306 says a link revoked by cleanup is expired and one revoked manually is
		// revoked. accessRequestSetupState.server.ts:57 calls every revoked latest link 'replaced', and
		// membersSettings.server.ts:238 counts 'replaced' as a credential in hand. The cleanup cron
		// (accountSetupLinks.server.ts:664) writes exactly this row for every unclaimed link that lapsed.
		it("a lapsed setup link reads 'expired' until cleanup retires it, then 'replaced'", () => {
			const lapsed = setupLink({ expires_at: PAST });
			const retired = setupLink({ expires_at: PAST, revoked_at: NOW.toISOString(), revocation_reason: 'cleanup' });
			const classify = (latestLink: AccessRequestSetupLink) =>
				classifyAccessRequestSetupState({
					status: 'approved',
					setupCompletedAt: null,
					latestLink,
					latestDelivery: delivery('sent'),
					now: NOW
				});
			expect(classify(lapsed)).toBe('expired');
			expect(revokedSetupLinkStatus('cleanup')).toBe('expired');
			expect(classify(retired)).toBe('replaced');
			expect(REVOCATION_REASONS.map((reason) => classify({ ...retired, revocation_reason: reason }))).toEqual([
				'replaced',
				'replaced',
				'replaced',
				'replaced'
			]);
		});
	});
});
