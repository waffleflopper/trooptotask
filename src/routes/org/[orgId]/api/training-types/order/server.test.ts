import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, expect, it, vi } from 'vitest';
import { fail } from '$lib/errors';
import { createTestContext } from '$features/training/server/trainingPersistence.test-support.server';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _putConfig } from './+server';

const A = 'e6110000-0000-0000-0000-000000000401';
const B = 'e6110000-0000-0000-0000-000000000402';
const C = 'e6110000-0000-0000-0000-000000000403';
const choice = { trainingTypeIds: [C, A, B], expectedTrainingTypeIds: [A, B, C] };

function context(options?: Parameters<typeof createTestContext>[0]) {
	const ctx = createTestContext(options);
	ctx.store.seed('training_types', [
		{ id: A, organization_id: ctx.auth.orgId, name: 'A', sort_order: 10 },
		{ id: B, organization_id: ctx.auth.orgId, name: 'B', sort_order: 20 },
		{ id: C, organization_id: ctx.auth.orgId, name: 'C', sort_order: 30 },
		{ id: 'foreign', organization_id: 'another-org', name: 'Foreign', sort_order: 99 }
	]);
	return ctx;
}

const put = (ctx: ReturnType<typeof context>, input: Record<string, unknown>) =>
	handleUseCaseRequest(_putConfig, ctx, input, () => ctx);
const positions = async (ctx: ReturnType<typeof context>) =>
	(await ctx.trainingCatalog.listTypes()).map(({ id, sortOrder }) => [id, sortOrder]);

describe('PUT Training type order', () => {
	it('saves every position from zero in one command and audits the Organization', async () => {
		const ctx = context();
		expect(await put(ctx, choice)).toEqual({ success: true });
		expect(await positions(ctx)).toEqual([
			[C, 0],
			[A, 1],
			[B, 2]
		]);
		expect(await ctx.store.findOne('training_types', 'another-org', { id: 'foreign' })).toMatchObject({
			sort_order: 99
		});
		expect(ctx.auditPort.events).toMatchObject([
			{
				action: 'training_type.reordered',
				resourceType: 'organization',
				resourceId: ctx.auth.orgId,
				details: { count: 3 }
			}
		]);
	});

	it('waits for its audit entry before acknowledging the order', async () => {
		const ctx = context();
		let started!: () => void;
		let release!: () => void;
		const auditStarted = new Promise<void>((resolve) => {
			started = resolve;
		});
		const delivered = new Promise<void>((resolve) => {
			release = resolve;
		});
		vi.spyOn(ctx.audit, 'log').mockImplementation(async () => {
			started();
			await delivered;
		});
		let acknowledged = false;
		const response = put(ctx, choice).then(() => {
			acknowledged = true;
		});
		await auditStarted;
		expect(acknowledged).toBe(false);
		release();
		await response;
		expect(acknowledged).toBe(true);
	});

	it('rejects a repeated ID with 400 before the catalog sees it', async () => {
		const ctx = context();
		const setTypeOrder = vi.spyOn(ctx.trainingCatalog, 'setTypeOrder');
		await expect(put(ctx, { ...choice, trainingTypeIds: [A, A, B] })).rejects.toMatchObject({ status: 400 });
		expect(setTypeOrder).not.toHaveBeenCalled();
		expect(ctx.auditPort.events).toEqual([]);
	});

	it.each([
		[400, 'Choose every Training type once'],
		[409, 'The Training type order changed. Reload and try again.']
	])('does not audit an order the catalog refuses with %s', async (status, message) => {
		const ctx = context();
		vi.spyOn(ctx.trainingCatalog, 'setTypeOrder').mockImplementation(async () => fail(status, message));
		await expect(put(ctx, choice)).rejects.toMatchObject({ status, message });
		expect(ctx.auditPort.events).toEqual([]);
	});

	it.each(['viewer', 'scoped'] as const)('denies a %s actor with 403 without changing order', async (actor) => {
		const ctx = context({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'none',
					personnel: 'none',
					training: actor === 'viewer' ? 'view' : 'configure',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				},
				...(actor === 'scoped'
					? { scopeSet: groupCoverageForTest({ kind: 'groups' as const, groupIds: ['group-1'] }) }
					: {})
			}
		});
		await expect(put(ctx, choice)).rejects.toMatchObject({ status: 403 });
		expect(await positions(ctx)).toEqual([
			[A, 10],
			[B, 20],
			[C, 30]
		]);
		expect(ctx.auditPort.events.filter(({ action }) => action === 'training_type.reordered')).toEqual([]);
	});
});
