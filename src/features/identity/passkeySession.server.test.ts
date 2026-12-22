import type { Session, User } from '@supabase/supabase-js';
import type { SupabaseClient } from '$lib/server/database';
import { describe, expect, it, vi } from 'vitest';
import { readIdentityAdmission } from './admission.server';
import { isSignedInSession } from './mfaGate.server';
import { passwordSessionToken } from './test-support/passwordSession';

vi.mock('$env/dynamic/private', () => ({ env: process.env }));

const userId = '11111111-1111-4111-8111-111111111111';
const session = {
	access_token: passwordSessionToken(userId, 'a', undefined, 'passkey'),
	user: { id: userId }
} as Session;

function admission(nextLevel: 'aal1' | 'aal2') {
	return readIdentityAdmission({
		pathname: '/dashboard',
		method: 'GET',
		signInPath: '/auth/login',
		cookies: { get: () => undefined, delete: () => {} },
		session,
		user: { id: userId } as User,
		supabase: {
			auth: {
				mfa: {
					getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel }, error: null })
				}
			},
			rpc: async () => ({ data: false, error: null })
		} as unknown as SupabaseClient
	});
}

describe('a passkey session', () => {
	it('is an ordinary sign-in while the switch is on', async () => {
		vi.stubEnv('PASSKEYS_ENABLED', 'true');
		await expect(admission('aal1')).resolves.toMatchObject({ status: 'allowed', actor: { userId } });
	});

	it('does not satisfy two-factor', async () => {
		vi.stubEnv('PASSKEYS_ENABLED', 'true');
		await expect(admission('aal2')).resolves.toEqual({ status: 'redirect', code: 303, location: '/auth/mfa-verify' });
	});

	it('is not a sign-in while the switch is off', async () => {
		vi.stubEnv('PASSKEYS_ENABLED', 'false');
		expect(isSignedInSession(session, { id: userId })).toBe(false);
		await expect(admission('aal1')).resolves.toMatchObject({ status: 'allowed', actor: null });
	});
});
