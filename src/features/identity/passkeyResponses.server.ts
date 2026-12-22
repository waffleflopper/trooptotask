import { json } from '@sveltejs/kit';
import { INCORRECT_CURRENT_PASSWORD_MESSAGE, MFA_DISABLE_CODE_REJECTED_MESSAGE } from './contracts';
import type { PasskeyFailure } from './passkeys.server';

const FAILURES = {
	off: [404, 'Passkey sign-in is not turned on.'],
	unauthorized: [401, 'Sign in again before changing passkeys.'],
	invalid: [400, 'That request could not be read. Reload and try again.'],
	// One message for every refused sign-in, so it never says whether an account exists.
	'sign-in-rejected': [401, "That passkey didn't work. Sign in with your password instead."],
	'not-added': [400, 'That passkey could not be added. Try again.'],
	expired: [409, 'That took too long. Start again.'],
	exists: [409, 'That passkey is already on your account.'],
	full: [409, 'Your account has the most passkeys allowed. Remove one first.'],
	'not-found': [404, 'That passkey is no longer on your account. Reload the page.'],
	unavailable: [503, 'Passkeys are not responding. Try again.']
} as const;

export function passkeyFailureResponse(failure: PasskeyFailure): Response {
	switch (failure.status) {
		case 'limited':
			return json(
				{ error: 'Too many attempts. Please wait and try again.' },
				{ status: 429, headers: { 'Retry-After': String(failure.retryAfterSeconds) } }
			);
		case 'proof-required':
			return json(
				{
					error:
						failure.proof === 'code'
							? 'Enter the 6-digit code from your authenticator app.'
							: 'Enter your current password.',
					proof: failure.proof
				},
				{ status: 400 }
			);
		case 'proof-rejected':
			return json(
				{
					error: failure.proof === 'code' ? MFA_DISABLE_CODE_REJECTED_MESSAGE : INCORRECT_CURRENT_PASSWORD_MESSAGE,
					proof: failure.proof
				},
				{ status: 401 }
			);
		default: {
			const [status, error] = FAILURES[failure.status];
			return json({ error }, { status });
		}
	}
}
