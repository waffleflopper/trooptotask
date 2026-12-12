import { describe, expect, it, vi } from 'vitest';
import { createTestAuthContext } from '$lib/server/adapters/testContext.test-support';
import { readAdminAttention, type AdminAttentionContext } from './adminAttention.server';
import type { OrganizationPendingInvitationFact } from './organizationSettingsTypes';

const NOW = new Date('2026-06-10T12:00:00.000Z');
const HOUR = 3_600_000;
const at = (hoursFromNow: number) => new Date(NOW.getTime() + hoursFromNow * HOUR).toISOString();

function invitation(
	id: string,
	hoursFromNow: number,
	latestDeliveryStatus: OrganizationPendingInvitationFact['latestDeliveryStatus'] = 'sent'
): OrganizationPendingInvitationFact {
	return { id, email: `${id}@example.invalid`, expiresAt: at(hoursFromNow), latestDeliveryStatus };
}

function context(
	facts: OrganizationPendingInvitationFact[],
	overrides: Partial<AdminAttentionContext> = {}
): AdminAttentionContext {
	return {
		auth: createTestAuthContext({ role: 'admin', orgId: 'org-1' }),
		audit: { log: vi.fn(async () => {}) },
		organizationSettings: { listUnexpiredPendingInvitations: vi.fn(async () => facts) },
		readPendingApprovals: async () => [],
		...overrides
	};
}

describe('admin attention invitations', () => {
	it('refuses a member before reading any invitation', async () => {
		const ctx = context([invitation('one', 10)], {
			auth: createTestAuthContext({ role: 'member', isPrivileged: false, canManageMembers: false, orgId: 'org-1' })
		});

		await expect(readAdminAttention(ctx, NOW).invitations).rejects.toMatchObject({ status: 403 });
		expect(ctx.organizationSettings.listUnexpiredPendingInvitations).not.toHaveBeenCalled();
	});
});
