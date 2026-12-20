import { createServerClient } from '@supabase/ssr';
import type { Database } from '$lib/server/database';
import { error } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { stringify } from 'devalue';
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY } from '$env/static/public';
import { checkRateLimit } from '$lib/access/rateLimit.server';
import { auditLog } from '$lib/audit/index.server';
import { createAuthCookieWriter, readIdentitySession, readIdentityAdmission } from '$features/identity/index.server';
import { signInPathFor } from '$features/identity/contracts';
import { requireActiveOrganization } from '$features/organization/index.server';
import { captureHandle, handleServerError } from '$lib/server/adapters/errorCapture.server';
import { validateEnv } from '$lib/server/env';

validateEnv();

const securityHeaders: Record<string, string> = {
	'X-Frame-Options': 'DENY',
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'strict-origin-when-cross-origin',
	'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
	'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
	'X-DNS-Prefetch-Control': 'off'
};

const appHandle: Handle = async ({ event, resolve }) => {
	const clientIp = event.getClientAddress();
	const rateCheck = checkRateLimit(clientIp, event.url.pathname, event.request.method);
	if (rateCheck.limited) {
		if (rateCheck.firstRefusal) {
			await auditLog(
				{
					action: 'security.rate_limit_exceeded',
					resourceType: 'request',
					severity: 'warning',
					details: { pathname: event.url.pathname.slice(0, 200), method: event.request.method }
				},
				{ userId: null, ip: clientIp }
			);
		}
		const enhancedForm = event.request.headers.get('x-sveltekit-action') === 'true';
		const body = enhancedForm
			? { type: 'failure', status: 429, data: stringify({ error: 'Too many requests. Please wait and try again.' }) }
			: { error: 'Too many requests' };
		return new Response(JSON.stringify(body), {
			status: 429,
			headers: {
				'Content-Type': 'application/json',
				'Retry-After': String(Math.ceil(rateCheck.retryAfterMs / 1000))
			}
		});
	}

	const requestUserStorageItems = new Map<string, string>();
	const requestUserStorage = {
		getItem: (key: string) => requestUserStorageItems.get(key) ?? null,
		setItem: (key: string, value: string) => {
			requestUserStorageItems.set(key, value);
		},
		removeItem: (key: string) => {
			requestUserStorageItems.delete(key);
		}
	};

	const authCookies = createAuthCookieWriter(event.cookies);
	event.locals.supabase = createServerClient<Database>(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY, {
		auth: {
			userStorage: requestUserStorage
		},
		cookies: {
			encode: 'tokens-only',
			getAll: () => event.cookies.getAll(),
			setAll: authCookies.setAll
		}
	});

	event.locals.actor = null;
	event.locals.mfaPending = false;
	event.locals.hasTwoFactor = null;
	event.locals.authFlow = null;
	event.locals.organizationAdmissions = new Map();
	event.locals.organizationRouteReads = new Map();
	event.locals.session = null;
	event.locals.user = null;
	const identity = await readIdentitySession({
		supabase: event.locals.supabase,
		cookies: event.cookies,
		supabaseUrl: PUBLIC_SUPABASE_URL,
		pathname: event.url.pathname,
		userStorage: requestUserStorage
	});
	if (identity.status === 'unavailable') {
		error(
			503,
			identity.reason === 'lifetime'
				? 'Unable to verify session lifetime'
				: 'Unable to confirm sign-out. Please try again.'
		);
	}
	const { session, user, suspension } = identity;
	event.locals.session = session;
	event.locals.user = user;
	const admission = await readIdentityAdmission({
		supabase: event.locals.supabase,
		session,
		user,
		cookies: event.cookies,
		pathname: event.url.pathname,
		method: event.request.method,
		signInPath: signInPathFor({
			url: event.url,
			method: event.request.method,
			accept: event.request.headers.get('accept'),
			isDataRequest: event.isDataRequest
		}),
		suspension
	});
	if (admission.status === 'unavailable') return new Response(admission.message, { status: admission.code });
	if (admission.status === 'redirect') {
		return new Response(null, { status: admission.code, headers: { Location: admission.location } });
	}
	event.locals.actor = admission.actor;
	event.locals.mfaPending = admission.mfaPending;
	event.locals.hasTwoFactor = admission.hasTwoFactor;
	event.locals.authFlow = admission.authFlow;

	// Layouts do not protect endpoints/actions.
	const orgSegment = event.params?.orgId;
	const organizationRoute: string = '/org/[orgId]';
	const isOrganizationRoute =
		event.route?.id === organizationRoute || event.route?.id?.startsWith(`${organizationRoute}/`);
	const isOrganizationApi = event.route?.id?.startsWith('/org/[orgId]/api/');
	const isWriteRequest = !['GET', 'HEAD', 'OPTIONS'].includes(event.request.method);
	if (isOrganizationRoute && orgSegment && (isWriteRequest || isOrganizationApi)) {
		await requireActiveOrganization(event.locals, orgSegment);
	}

	let response: Response;
	try {
		response = await resolve(event, {
			filterSerializedResponseHeaders(name) {
				return name === 'content-range' || name === 'x-supabase-api-version';
			}
		});
	} finally {
		authCookies.markResponseGenerated();
	}

	// A signed-in response can name people. Without this the browser keeps it, and Back shows it after sign-out.
	if (user && !response.headers.has('cache-control')) response.headers.set('cache-control', 'private, no-store');

	return response;
};

export const handle: Handle = async ({ event, resolve }) => {
	const response = await captureHandle({
		event,
		resolve: async (scopedEvent) => appHandle({ event: scopedEvent, resolve })
	});
	for (const [header, value] of Object.entries(securityHeaders)) {
		response.headers.set(header, value);
	}
	return response;
};

export const handleError = handleServerError;
