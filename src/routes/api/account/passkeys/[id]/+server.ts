import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { passkeyFailureResponse, removePasskey, renamePasskey } from '$features/identity/index.server';

export const PATCH: RequestHandler = async ({ request, locals, params }) => {
	const body: unknown = await request.json().catch(() => null);
	const result = await renamePasskey(locals, params.id, body);
	return result.status === 'ok' ? json({ ok: true }) : passkeyFailureResponse(result);
};

export const DELETE: RequestHandler = async ({ request, locals, params, getClientAddress }) => {
	const body: unknown = await request.json().catch(() => null);
	const result = await removePasskey(locals, params.id, body, { ip: getClientAddress() });
	return result.status === 'ok' ? json({ ok: true }) : passkeyFailureResponse(result);
};
