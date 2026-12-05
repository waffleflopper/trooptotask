import { describe, expect, it } from 'vitest';
import type { DashboardAdminAttentionState } from '../contracts';
import type { DashboardAccess } from './dashboardAccess';
import type { DashboardInputs } from './dashboardInputs';
import { composeDashboardSections } from './dashboardSections';
import { DASHBOARD_SECTIONS } from './dashboardSectionRegistry';
import { adminAttention } from './adminAttention';

const archive = { kind: 'archive', count: 2, oldestCreatedAt: '2026-10-21T15:00:00Z' } as const;
const failed = {
	id: 'invite-failed',
	email: 'failed@example.invalid',
	expiresAt: '2026-11-20T12:00:00Z',
	reason: 'deliveryFailed'
} as const;
const expiring = {
	id: 'invite-expiring',
	email: 'soon@example.invalid',
	expiresAt: '2026-10-28T12:00:00Z',
	reason: 'expiringSoon'
} as const;

function inputs(adminAttention: DashboardAdminAttentionState): DashboardInputs {
	return {
		today: '2026-10-26',
		timeZone: 'UTC',
		forecastDays: [],
		page: { orgId: 'org-1', orgName: 'Test Unit', adminAttention }
	} as unknown as DashboardInputs;
}

type Approvals = readonly (typeof archive)[];
type Invitations = readonly {
	id: string;
	email: string;
	expiresAt: string;
	reason: 'deliveryFailed' | 'expiringSoon';
}[];
const ready = (approvals: Approvals, invitations: Invitations = []) =>
	inputs({ status: 'ready', approvals, invitations });

describe('adminAttention', () => {
	it('dates an expiry by the viewer day, so a late-evening expiry is still today', () => {
		const [item] = adminAttention(ready([], [{ ...expiring, expiresAt: '2026-10-26T23:30:00Z' }]));

		expect(item?.timing).toBe('expires today');
	});
});

describe('the administration section', () => {
	const access = (isPrivileged: boolean): DashboardAccess => ({ can: () => true, isPrivileged });
	const only = DASHBOARD_SECTIONS.filter((section) => section.id === 'administration');

	it('queues the rows for an owner or admin', () => {
		const parts = composeDashboardSections(only, ready([archive], [failed]), [], access(true));

		expect(parts.needsYou.ranked.map((item) => item.id)).toEqual(['invitation:invite-failed', 'approvals:archive']);
	});

	it('adds neither rows nor a loading or failed state for anyone else', () => {
		for (const state of [ready([archive], [failed]), inputs({ status: 'pending' }), inputs({ status: 'failed' })]) {
			const parts = composeDashboardSections(only, state, [], access(false));

			expect(parts.needsYou.ranked).toEqual([]);
			expect(parts.needsYouLoads).toEqual([]);
		}
	});
});
