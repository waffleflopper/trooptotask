import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, expect, it } from 'vitest';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { enforceLoadAuthorization, enforceRouteAuthorization } from './serverPolicy.server';

const NO_CAPABILITIES = {
	calendar: 'none',
	personnel: 'none',
	training: 'none',
	criticalTasks: 'none',
	onboarding: 'none',
	ratingScheme: 'none'
} as const;

describe('route authorization', () => {
	it('enforces policy actions for route-level authorization', async () => {
		const ctx = createTestContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: { ...NO_CAPABILITIES, criticalTasks: 'operate' },
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['group-alpha'] })
			}
		});

		await enforceRouteAuthorization(ctx, {
			mutation: true,
			policyAction: POLICY_ACTION_CATALOG.criticalTasks.recordCompletion,
			policyResource: { kind: 'group', groupId: 'group-alpha' }
		});
	});

	it('uses policy decision denial audit for route-level failures', async () => {
		const ctx = createTestContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: { ...NO_CAPABILITIES, criticalTasks: 'view' },
				scopeSet: { kind: 'organization' }
			}
		});

		await expect(
			enforceRouteAuthorization(ctx, {
				mutation: true,
				policyAction: POLICY_ACTION_CATALOG.criticalTasks.recordCompletion,
				policyResource: { kind: 'organization' }
			})
		).rejects.toMatchObject({ status: 403 });

		expect(ctx.auditPort.events).toEqual([
			expect.objectContaining({
				action: 'policy.denied',
				resourceType: 'criticalTasks.recordCompletion',
				details: expect.objectContaining({
					policyAction: 'criticalTasks.recordCompletion',
					reasonCode: 'denied:missing-capability'
				})
			})
		]);
	});

	it('enforces policy actions for loads without route-specific logic', async () => {
		const ctx = createTestContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: { ...NO_CAPABILITIES, training: 'view' },
				scopeSet: { kind: 'organization' }
			}
		});

		await enforceLoadAuthorization(ctx, {
			policyAction: POLICY_ACTION_CATALOG.training.viewRecords,
			policyResource: { kind: 'organization' }
		});
	});

	it('authorizes governance loads for an admin without feature grants', async () => {
		const ctx = createTestContext({
			auth: {
				role: 'admin',
				isPrivileged: true,
				capabilityMap: NO_CAPABILITIES,
				scopeSet: { kind: 'organization' }
			}
		});

		await enforceLoadAuthorization(ctx, {
			policyAction: POLICY_ACTION_CATALOG.organization.accessGovernance
		});
	});

	it('denies governance loads for a member', async () => {
		const ctx = createTestContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: NO_CAPABILITIES,
				scopeSet: { kind: 'organization' }
			}
		});

		await expect(
			enforceLoadAuthorization(ctx, {
				policyAction: POLICY_ACTION_CATALOG.organization.accessGovernance
			})
		).rejects.toMatchObject({ status: 403 });

		expect(ctx.auditPort.events).toEqual([
			expect.objectContaining({
				action: 'policy.denied',
				resourceType: 'organization.accessGovernance',
				details: expect.objectContaining({
					policyAction: 'organization.accessGovernance',
					reasonCode: 'denied:governance-role'
				})
			})
		]);
	});

	it('defaults identity-owned route policy resources to the authenticated actor', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'user-alpha',
				role: 'member',
				isPrivileged: false,
				capabilityMap: NO_CAPABILITIES,
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['group-alpha'] })
			}
		});

		await enforceRouteAuthorization(ctx, {
			policyAction: POLICY_ACTION_CATALOG.identity.updateOwnPreferences
		});
	});

	it('denies identity-owned route policies when an explicit resource points at another user', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'user-alpha',
				role: 'member',
				isPrivileged: false,
				capabilityMap: NO_CAPABILITIES,
				scopeSet: { kind: 'organization' }
			}
		});

		await expect(
			enforceRouteAuthorization(ctx, {
				policyAction: POLICY_ACTION_CATALOG.identity.updateOwnPreferences,
				policyResource: { kind: 'user', userId: 'user-bravo' }
			})
		).rejects.toMatchObject({ status: 403, message: 'You can only manage your own resources' });

		expect(ctx.auditPort.events).toEqual([
			expect.objectContaining({
				action: 'policy.denied',
				resourceType: 'identity.updateOwnPreferences',
				details: expect.objectContaining({
					policyAction: 'identity.updateOwnPreferences',
					reasonCode: 'denied:not-resource-owner',
					resource: { kind: 'user', userId: 'user-bravo' }
				})
			})
		]);
	});
});
