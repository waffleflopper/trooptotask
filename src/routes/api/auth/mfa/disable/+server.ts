import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { MFA_DISABLE_CODE_REJECTED_MESSAGE } from '$features/identity/contracts';
import { disableIdentityMfa, MFA_CODE_RATE_LIMIT_MESSAGE } from '$features/identity/index.server';

export const POST: RequestHandler = async ({ request, locals }) => {
	const body: unknown = await request.json().catch(() => null);
	const code = body && typeof body === 'object' && 'code' in body ? body.code : undefined;
	const result = await disableIdentityMfa(locals, code);
	switch (result.status) {
		case 'disabled':
			return json({ ok: true }, { status: 200 });
		case 'invalid':
			return json({ error: 'Enter the 6-digit code from your authenticator app.' }, { status: 400 });
		case 'factors-unavailable':
			return json({ error: 'Unable to verify two-factor factors. Try again.' }, { status: 503 });
		case 'no-factor':
			return json({ error: 'No verified two-factor factor found.' }, { status: 400 });
		case 'challenge-denied':
			return json({ error: MFA_DISABLE_CODE_REJECTED_MESSAGE }, { status: 401 });
		case 'challenge-unavailable':
			return json({ error: 'Unable to verify the two-factor code. Try again.' }, { status: 503 });
		case 'removal-denied':
			return json(
				{ error: 'Unable to disable two-factor. Reload to check its status before retrying.' },
				{ status: 401 }
			);
		case 'removal-unconfirmed':
			return json({ error: 'Unable to confirm two-factor removal. Reload to check its status.' }, { status: 503 });
		case 'unavailable':
			return json(
				{ error: 'Unable to disable two-factor. Reload to check its status before retrying.' },
				{ status: 503 }
			);
		case 'unauthorized':
			return json({ error: 'Please sign in before managing two-factor.' }, { status: 401 });
		case 'limited':
			return json(
				{ error: MFA_CODE_RATE_LIMIT_MESSAGE },
				{ status: 429, headers: { 'Retry-After': String(result.retryAfterSeconds) } }
			);
		case 'limit-unavailable':
			return json(
				{ error: 'Unable to disable two-factor. Reload to check its status before retrying.' },
				{ status: 503 }
			);
	}
};
