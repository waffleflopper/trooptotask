import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { passkeyFailureResponse, startPasskeyRegistration } from '$features/identity/index.server';

export const POST: RequestHandler = async ({ request, locals, getClientAddress }) => {
	const body: unknown = await request.json().catch(() => null);
	const result = await startPasskeyRegistration(locals, body, { ip: getClientAddress() });
	if (result.status !== 'ok') return passkeyFailureResponse(result);
	return json({ ticket: result.ticket, options: result.options });
};
