import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { streamSettingsNavCounts } from './settingsShell.server';

const ADMIN = { orgId: 'org-a', role: 'admin', isPrivileged: true } as const;
const FAR_FUTURE = '2999-01-01T00:00:00.000Z';
const LONG_PAST = '2000-01-01T00:00:00.000Z';

function invite(id: string, expiresAt: string, orgId = 'org-a') {
	return { id, organization_id: orgId, email: `${id}@example.invalid`, status: 'pending', expires_at: expiresAt };
}

const NOW = new Date('2026-08-04T12:00:00.000Z');

function hoursFromNow(hours: number) {
	return new Date(NOW.getTime() + hours * 3_600_000).toISOString();
}

describe('settings nav counts', () => {
	afterEach(() => vi.useRealTimers());

	it('splits the invitations that need follow-up by why, and leaves out healthy and lapsed ones', async () => {
		vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
		const ctx = createTestContext({ auth: ADMIN });
		ctx.store.seed('organization_invitations', [
			invite('failed', FAR_FUTURE),
			invite('failed-and-soon', hoursFromNow(10)),
			invite('soon-a', hoursFromNow(24)),
			invite('soon-b', hoursFromNow(48)),
			invite('healthy', FAR_FUTURE),
			invite('lapsed', LONG_PAST),
			invite('other-org', hoursFromNow(5), 'org-b')
		]);
		ctx.store.seed('organization_invitation_email_outbox', [
			{ id: 'd1', invitation_id: 'failed', organization_id: 'org-a', status: 'failed', created_at: LONG_PAST },
			{ id: 'd2', invitation_id: 'failed-and-soon', organization_id: 'org-a', status: 'failed', created_at: LONG_PAST }
		]);
		const counts = streamSettingsNavCounts(ctx, async () => []);

		await expect(counts.invitationsToFollowUp).resolves.toEqual({ deliveryFailed: 2, expiringSoon: 2 });
		await expect(counts.pendingInvitations).resolves.toBe(5);
	});
});
