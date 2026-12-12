import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, expect, it } from 'vitest';
import type { GroupCoverage } from '$lib/access/memberAccessShape';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _putConfig } from './+server';

const alpha = '0a000000-0000-4000-8000-000000000001';
const bravo = '0b000000-0000-4000-8000-000000000002';
const charlie = '0c000000-0000-4000-8000-000000000003';

function context(scopeSet: GroupCoverage = { kind: 'organization' }) {
	const ctx = createTestContext({
		auth: {
			role: 'member',
			isPrivileged: false,
			canManageMembers: false,
			capabilityMap: {
				calendar: 'none',
				personnel: 'configure',
				training: 'none',
				criticalTasks: 'none',
				onboarding: 'none',
				ratingScheme: 'none'
			},
			scopeSet
		}
	});
	ctx.store.seed('groups', [
		{ id: alpha, organization_id: ctx.auth.orgId, name: 'Alpha', sort_order: 0 },
		{ id: bravo, organization_id: ctx.auth.orgId, name: 'Bravo', sort_order: 1 },
		{ id: charlie, organization_id: ctx.auth.orgId, name: 'Charlie', sort_order: 2 }
	]);
	return ctx;
}

const reorder = (ctx: ReturnType<typeof context>, groupIds: string[], expectedGroupIds = [alpha, bravo, charlie]) =>
	handleUseCaseRequest(_putConfig, ctx, { groupIds, expectedGroupIds }, () => ctx);

async function savedOrder(ctx: ReturnType<typeof context>) {
	const rows = await ctx.store.findMany<{ id: string; sort_order: number }>('groups', ctx.auth.orgId);
	return rows.toSorted((a, b) => a.sort_order - b.sort_order).map((row) => row.id);
}

describe('PUT /api/groups/order', () => {
	it('saves the display order, accepts a replay and audits each save', async () => {
		const ctx = context();

		await expect(reorder(ctx, [charlie, alpha, bravo])).resolves.toEqual({ success: true });
		expect(await savedOrder(ctx)).toEqual([charlie, alpha, bravo]);
		await expect(reorder(ctx, [charlie, alpha, bravo])).resolves.toEqual({ success: true });
		expect(ctx.auditPort.events).toEqual([
			expect.objectContaining({ action: 'group.reordered', details: { count: 3 } }),
			expect.objectContaining({ action: 'group.reordered', details: { count: 3 } })
		]);
	});

	it('rejects an order that is not a list of Group IDs without saving or auditing', async () => {
		const ctx = context();

		await expect(reorder(ctx, ['not-a-uuid'])).rejects.toMatchObject({ status: 400 });
		expect(await savedOrder(ctx)).toEqual([alpha, bravo, charlie]);
		expect(ctx.auditPort.events).toEqual([]);
	});

	it('denies a Group-scoped Personnel configurer', async () => {
		const ctx = context(groupCoverageForTest({ kind: 'groups', groupIds: [alpha, bravo, charlie] }));

		await expect(reorder(ctx, [charlie, alpha, bravo])).rejects.toMatchObject({ status: 403 });
		expect(await savedOrder(ctx)).toEqual([alpha, bravo, charlie]);
	});
});
