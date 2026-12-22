import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { afterSignInPath, sanitizeAuthNextPath } from '$features/identity/contracts';
import { finishPasskeySignIn, passkeyFailureResponse } from '$features/identity/index.server';

export const POST: RequestHandler = async ({ request, locals, getClientAddress }) => {
	const body: unknown = await request.json().catch(() => null);
	const result = await finishPasskeySignIn(locals, body, { ip: getClientAddress() });
	if (result.status !== 'ok') return passkeyFailureResponse(result);
	const next = body && typeof body === 'object' && 'next' in body ? sanitizeAuthNextPath(body.next) : null;
	return json({ redirectTo: afterSignInPath(result.mfaPending, next) });
};
