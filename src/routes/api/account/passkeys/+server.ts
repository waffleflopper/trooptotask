import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { finishPasskeyRegistration, passkeyFailureResponse } from '$features/identity/index.server';

export const POST: RequestHandler = async ({ request, locals }) => {
	const body: unknown = await request.json().catch(() => null);
	const result = await finishPasskeyRegistration(locals, body);
	if (result.status !== 'ok') return passkeyFailureResponse(result);
	return json({ passkey: result.passkey }, { status: 201 });
};
