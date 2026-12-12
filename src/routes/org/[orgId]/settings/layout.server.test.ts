import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeletionRequestTestStore } from '$features/deletion-requests/deletionRequests.test-support.server';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { createReadyAppShellRouteData, createOrganizationLoadEventData } from '../appShell.test-support';
import type { SettingsNavCounts } from '$features/organization/contracts';

const { loadWithContextMock, requestStoreMock } = vi.hoisted(() => ({
	loadWithContextMock: vi.fn(),
	requestStoreMock: vi.fn()
}));

vi.mock('$lib/server/adapters/httpAdapter', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/httpAdapter')>(
		'$lib/server/adapters/httpAdapter'
	);

	return {
		...actual,
		loadWithContext: loadWithContextMock,
		createRequestDeletionRequestStore: requestStoreMock
	};
});

import { load } from './+layout.server';
import { loadWithContextCore } from '$lib/server/adapters/httpAdapter';

describe('settings layout server load', () => {
	beforeEach(() => {
		loadWithContextMock.mockReset();
		requestStoreMock.mockReset();
	});

	it('authorizes organization governance access through the policy evaluator', async () => {
		const ctx = createTestContext({
			auth: {
				orgId: 'org-1',
				role: 'admin',
				isPrivileged: true,
				capabilityMap: {
					calendar: 'view',
					personnel: 'view',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		requestStoreMock.mockReturnValue(createDeletionRequestTestStore(ctx.store));
		loadWithContextMock.mockImplementationOnce(async (_locals, _cookies, _orgId, config) =>
			loadWithContextCore(ctx, config, () => ({
				auth: ctx.auth,
				audit: ctx.audit,
				store: ctx.store,
				roster: ctx.roster,
				organizationSettings: ctx.organizationSettings
			}))
		);

		const result = await load({
			cookies: {},
			route: { id: '/org/[orgId]/settings/general' },
			untrack: (fn: () => unknown) => fn(),
			depends: () => undefined,
			...createOrganizationLoadEventData(
				createReadyAppShellRouteData({
					orgId: 'org-1',
					orgName: 'Test Org',
					orgUrlSegment: 'test-org'
				})
			)
		} as never);

		expect(result).toMatchObject({
			canAccessOrganizationGovernance: true,
			settingsShell: {
				organization: {
					id: 'org-1',
					name: 'Test Org',
					urlSlug: 'test-org',
					urlSegment: 'test-org'
				},
				currentMember: {
					role: 'admin',
					isOwner: false,
					canManageMembers: true
				}
			}
		});
	});

	it('streams the nav counts without exposing invitation rows', async () => {
		const ctx = createTestContext({
			auth: {
				orgId: 'org-1',
				role: 'admin',
				isPrivileged: true,
				capabilityMap: {
					calendar: 'view',
					personnel: 'view',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		ctx.store.seed('organization_invitations', [
			{
				id: 'invite-1',
				organization_id: 'org-1',
				email: 'a@example.invalid',
				status: 'pending',
				expires_at: '2999-01-01T00:00:00.000Z'
			},
			{
				id: 'invite-2',
				organization_id: 'org-1',
				email: 'b@example.invalid',
				status: 'pending',
				expires_at: '2999-01-01T00:00:00.000Z'
			},
			{
				id: 'invite-expired',
				organization_id: 'org-1',
				email: 'c@example.invalid',
				status: 'pending',
				expires_at: '2000-01-01T00:00:00.000Z'
			},
			{
				id: 'invite-accepted',
				organization_id: 'org-1',
				email: 'd@example.invalid',
				status: 'accepted',
				expires_at: '2999-01-01T00:00:00.000Z'
			}
		]);
		ctx.store.seed('deletion_requests', [
			{ id: 'approval-1', organization_id: 'org-1', status: 'pending' },
			{ id: 'approval-2', organization_id: 'org-1', status: 'pending' },
			{ id: 'approval-approved', organization_id: 'org-1', status: 'approved' }
		]);
		requestStoreMock.mockReturnValue(createDeletionRequestTestStore(ctx.store));
		loadWithContextMock.mockImplementationOnce(async (_locals, _cookies, _orgId, config) =>
			loadWithContextCore(ctx, config, () => ({
				auth: ctx.auth,
				audit: ctx.audit,
				store: ctx.store,
				roster: ctx.roster,
				organizationSettings: ctx.organizationSettings
			}))
		);

		const result = await load({
			cookies: {},
			route: { id: '/org/[orgId]/settings/general' },
			untrack: (fn: () => unknown) => fn(),
			depends: () => undefined,
			...createOrganizationLoadEventData(
				createReadyAppShellRouteData({
					orgId: 'org-1',
					orgName: 'Test Org',
					orgUrlSegment: 'test-org'
				})
			)
		} as never);

		const counts = (result as { settingsNavCounts: SettingsNavCounts }).settingsNavCounts;
		await expect(counts.pendingInvitations).resolves.toBe(2);
		await expect(counts.pendingApprovals).resolves.toBe(2);
		expect(result).not.toHaveProperty('settingsShell.invitations');
	});

	it('lets policy denials block non-governance members before layout data is returned', async () => {
		const ctx = createTestContext({
			auth: {
				orgId: 'org-1',
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'view',
					personnel: 'configure',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		requestStoreMock.mockReturnValue(createDeletionRequestTestStore(ctx.store));
		loadWithContextMock.mockImplementationOnce(async (_locals, _cookies, _orgId, config) =>
			loadWithContextCore(ctx, config, () => ({
				auth: ctx.auth,
				audit: ctx.audit,
				store: ctx.store,
				roster: ctx.roster,
				organizationSettings: ctx.organizationSettings
			}))
		);

		await expect(
			load({
				cookies: {},
				route: { id: '/org/[orgId]/settings/general' },
				untrack: (fn: () => unknown) => fn(),
				depends: () => undefined,
				...createOrganizationLoadEventData(createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Org' }))
			} as never)
		).rejects.toMatchObject({
			status: 403,
			body: { message: 'You do not have permission to perform this action' }
		});
	});
});
