import type { Cookies } from '@sveltejs/kit';
import type { Session, User } from '@supabase/supabase-js';
import type { SupabaseClient } from '$lib/server/database';
import { readAccountSuspension } from './accountSuspension.server';
import { skipsSuspensionCheck } from './admission.server';
import { getPendingAuthFlowCookieName, isPasswordAuthenticatedSession, readAuthSessionMarker } from './mfaGate.server';
import {
	buildTrustedUserFromClaims,
	clearSupabaseAuthCookies,
	getSupabaseAuthStorageKey,
	hasSupabaseAuthCookie,
	readSessionLifetime
} from './supabaseSession.server';

type RequestSessionResult =
	| { status: 'resolved'; session: Session | null; user: User | null; suspension?: Promise<boolean | null> }
	| { status: 'unavailable'; reason: 'lifetime' | 'revocation' };

const STALE_SUPABASE_AUTH_ERROR_CODES = new Set([
	'refresh_token_not_found',
	'refresh_token_already_used',
	'session_not_found',
	'session_expired'
]);

// Mirrors auth-js EXPIRY_MARGIN_MS, inside which its next provider call refreshes.
const AUTH_JS_REFRESH_MARGIN_MS = 90_000;
// Covers a streamed load, which can call the provider after cookies stop being writable. No
// maxDuration is configured; 300 s is Vercel's documented default, and the hosted limit is unverified.
const STREAM_REFRESH_ALLOWANCE_MS = 300_000;
const SESSION_REFRESH_AHEAD_MS = AUTH_JS_REFRESH_MARGIN_MS + STREAM_REFRESH_ALLOWANCE_MS;

function getAuthErrorCode(error: unknown): string | null {
	if (!error || typeof error !== 'object' || !('code' in error)) return null;
	return typeof error.code === 'string' ? error.code : null;
}

function isStaleSupabaseAuthError(error: unknown): boolean {
	const code = getAuthErrorCode(error);
	return Boolean(code && STALE_SUPABASE_AUTH_ERROR_CODES.has(code));
}

function buildTrustedSession(session: Session, user: User): Session {
	return {
		access_token: session.access_token,
		refresh_token: session.refresh_token,
		expires_in: session.expires_in,
		expires_at: session.expires_at,
		token_type: session.token_type,
		user
	};
}

export async function readIdentitySession({
	supabase,
	cookies,
	supabaseUrl,
	pathname,
	userStorage
}: {
	supabase: SupabaseClient;
	cookies: Cookies;
	supabaseUrl: string;
	pathname: string;
	userStorage: { setItem(key: string, value: string): void | Promise<void> };
}): Promise<RequestSessionResult> {
	const isLogout = pathname === '/auth/logout';
	const storageKey = getSupabaseAuthStorageKey(supabaseUrl);
	const hasAuthCookie = hasSupabaseAuthCookie(
		cookies.getAll().map(({ name }) => name),
		storageKey
	);

	if (!hasAuthCookie) {
		return { status: 'resolved', session: null, user: null };
	}

	const {
		data: { session: loadedSession },
		error: sessionError
	} = await supabase.auth.getSession().catch((error) => {
		if (isStaleSupabaseAuthError(error)) {
			clearSupabaseAuthCookies(cookies, storageKey);
			return { data: { session: null }, error };
		}
		throw error;
	});

	if (sessionError || !loadedSession?.access_token) {
		if (isStaleSupabaseAuthError(sessionError)) {
			clearSupabaseAuthCookies(cookies, storageKey);
		}
		return { status: 'resolved', session: null, user: null };
	}

	let session = loadedSession;
	if (session.expires_at !== undefined && session.expires_at * 1000 - Date.now() < SESSION_REFRESH_AHEAD_MS) {
		const { data: refreshedData, error: refreshError } = await supabase.auth
			.refreshSession()
			.catch((error: unknown) => ({ data: { session: null }, error }));
		if (isStaleSupabaseAuthError(refreshError)) {
			clearSupabaseAuthCookies(cookies, storageKey);
			return { status: 'resolved', session: null, user: null };
		}
		if (refreshedData.session?.access_token) session = refreshedData.session;
	}

	const { data: claimsData, error: claimsError } = await supabase.auth
		.getClaims(session.access_token)
		.catch((error) => {
			if (isStaleSupabaseAuthError(error)) {
				clearSupabaseAuthCookies(cookies, storageKey);
				return { data: null, error };
			}
			throw error;
		});
	if (claimsError || !claimsData?.claims) {
		if (isStaleSupabaseAuthError(claimsError)) {
			clearSupabaseAuthCookies(cookies, storageKey);
		}
		return { status: 'resolved', session: null, user: null };
	}

	// A JWT keeps getUser outside the auth lock, which the database reads below would otherwise wait on.
	const userRead = supabase.auth.getUser(session.access_token);
	const lifetimeRead = isLogout ? null : readSessionLifetime(supabase, session.access_token);
	const suspension = skipsSuspensionCheck(pathname)
		? undefined
		: readAccountSuspension({ supabase }, claimsData.claims.sub);

	const { data: userData, error: userError } = await userRead.catch((error) => {
		if (isStaleSupabaseAuthError(error)) {
			clearSupabaseAuthCookies(cookies, storageKey);
			return { data: null, error };
		}
		throw error;
	});
	const authenticatedUser = userData?.user ?? null;
	const userMatchesClaims = authenticatedUser?.id === claimsData.claims.sub;
	if (userError || !userMatchesClaims) {
		if (isStaleSupabaseAuthError(userError) || (!userError && !userMatchesClaims)) {
			clearSupabaseAuthCookies(cookies, storageKey);
		}
		return { status: 'resolved', session: null, user: null };
	}
	if (lifetimeRead) {
		const lifetime = await lifetimeRead;
		if (lifetime === 'unavailable') return { status: 'unavailable', reason: 'lifetime' };
		if (lifetime === 'expired') {
			const revoked = await supabase.auth.admin.signOut(session.access_token, 'global').catch(() => null);
			if (revoked?.error !== null) return { status: 'unavailable', reason: 'revocation' };
			clearSupabaseAuthCookies(cookies, storageKey);
			cookies.delete(getPendingAuthFlowCookieName(), { path: '/' });
			return { status: 'resolved', session: null, user: null };
		}
	}

	const user = buildTrustedUserFromClaims(claimsData.claims, authenticatedUser);
	const trustedSession = buildTrustedSession(session, user);
	if (
		!isLogout &&
		!isPasswordAuthenticatedSession(trustedSession, user) &&
		!readAuthSessionMarker(cookies, trustedSession, user)
	) {
		clearSupabaseAuthCookies(cookies, storageKey);
		cookies.delete(getPendingAuthFlowCookieName(), { path: '/' });
		return { status: 'resolved', session: null, user: null };
	}

	// getUser(jwt) skips the flag getUser() sets, so the MFA assurance check would warn on reading this verified stored user.
	// auth-js declares the flag protected and offers no public setter.
	const auth: object = supabase.auth;
	if ('suppressGetSessionWarning' in auth) auth.suppressGetSessionWarning = true;
	await userStorage.setItem(`${storageKey}-user`, JSON.stringify({ user: authenticatedUser }));
	return { status: 'resolved', session: trustedSession, user, ...(suspension && { suspension }) };
}
