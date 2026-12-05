vi.mock('$lib/server/supabase', () => ({ getAdminClient: () => ({ rpc: attemptStore.rpc }) }));
import { attemptStore } from '../../../../features/identity/test-support/passwordAttempt';
import { passwordSessionToken } from '../../../../features/identity/test-support/passwordSession';
import { passwordAttempt } from '$features/identity/index.server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$features/organization/index.server', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/organization/index.server')>()),
	autoAcceptOrgInvites: vi.fn().mockResolvedValue({ accepted: 2, unavailable: 0 })
}));

vi.mock('$features/identity/index.server', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$features/identity/index.server')>();
	return {
		...actual,
		upsertUserProfile: vi.fn().mockResolvedValue(undefined)
	};
});

import { upsertUserProfile } from '$features/identity/index.server';
import { autoAcceptOrgInvites } from '$features/organization/index.server';
import { POST } from './+server';

describe('POST /api/auth/finalize-invite', () => {
	afterEach(() => {
		vi.mocked(upsertUserProfile).mockClear();
		vi.mocked(autoAcceptOrgInvites).mockClear();
	});

	it.each([null, 'started', 'failed', 'pending', 'expired', 'unavailable', 'complete'] as const)(
		'allows activation only after persisted revocation completion: %s',
		async (state) => {
			const jar = new Map<string, string>();
			const cookies = {
				get: (name: string) => jar.get(name),
				set: (name: string, value: string) => {
					jar.set(name, value);
				},
				delete: vi.fn()
			};
			const locals = {
				user: {
					id: 'actor',
					email: 'person@example.test',
					user_metadata: { firstName: 'Jane', lastName: 'Smith', rank: 'SGT' }
				},
				session: {
					user: { id: 'actor' },
					access_token: passwordSessionToken('actor'),
					expires_at: Date.now() / 1000 + 600
				},
				authFlow: 'invite',
				supabase: {
					auth: {
						mfa: {
							getAuthenticatorAssuranceLevel: async () => ({
								data: { currentLevel: 'aal2', nextLevel: 'aal2' },
								error: null
							})
						}
					}
				}
			} as unknown as App.Locals;
			await passwordAttempt(locals, 'begin');
			if (state === null) attemptStore.row = null;
			else if (state === 'started' || state === 'failed' || state === 'complete') attemptStore.row!.state = state;
			else attemptStore.row!.state = 'pending';
			if (state === 'expired') attemptStore.row!.expiresAt = Date.now() / 1000 - 1;
			if (state === 'unavailable') attemptStore.unavailable = true;
			const response = await POST({ locals, cookies } as unknown as Parameters<typeof POST>[0]);
			if (state === 'complete') {
				expect(response.status).toBe(200);
				expect(autoAcceptOrgInvites).toHaveBeenCalledOnce();
			} else {
				expect(response.status).toBe(409);
				expect(await response.json()).toMatchObject({ accepted: 0, activated: false });
				expect(autoAcceptOrgInvites).not.toHaveBeenCalled();
				expect(upsertUserProfile).not.toHaveBeenCalled();
				expect(cookies.delete).not.toHaveBeenCalled();
			}
		}
	);
});
