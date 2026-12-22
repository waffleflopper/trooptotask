import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { passkeyFailureResponse, startPasskeySignIn } from '$features/identity/index.server';

export const POST: RequestHandler = async ({ getClientAddress }) => {
	const result = await startPasskeySignIn({ ip: getClientAddress() });
	if (result.status !== 'ok') return passkeyFailureResponse(result);
	return json({ challengeId: result.challengeId, options: result.options });
};
