import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, expect, it, vi } from 'vitest';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _deleteConfig, _getConfig, _patchConfig, _postConfig, _putConfig } from './+server';

const groupId = '11111111-1111-4111-8111-111111111111';
const otherGroupId = '33333333-3333-4333-8333-333333333333';
const memberId = '44444444-4444-4444-8444-444444444444';
const createdId = '55555555-5555-4555-8555-555555555555';

const configurer = {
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
	scopeSet: { kind: 'organization' }
} as const;

function group(id: string, name: string, sortOrder: number, parentId: string | null = null, depth: 1 | 2 | 3 = 1) {
	return { id, name, sortOrder, parentId, depth };
}

describe('/api/groups', () => {
	it('trims names and answers with the persisted Group for create, rename and delete', async () => {
		const ctx = createTestContext({ auth: configurer });
		ctx.groups.create = vi.fn(async (input) => group(groupId, input.name, input.sortOrder ?? 0));
		ctx.groups.deleteWithReassignment = vi.fn(async () => 0);

		await expect(handleUseCaseRequest(_postConfig, ctx, { name: '  Alpha  ' }, () => ctx)).resolves.toEqual(
			group(groupId, 'Alpha', 0)
		);
		ctx.store.seed('groups', [
			{ id: groupId, organization_id: ctx.auth.orgId, name: 'Before', sort_order: 1 },
			{ id: groupId, organization_id: 'other-org', name: 'Other', sort_order: 1 }
		]);
		await expect(
			handleUseCaseRequest(_putConfig, ctx, { id: groupId, name: '  After  ' }, () => ctx)
		).resolves.toMatchObject({ id: groupId, name: 'After', sortOrder: 1, parentId: null, depth: 1 as const });
		await expect(handleUseCaseRequest(_deleteConfig, ctx, { id: groupId }, () => ctx)).resolves.toEqual({
			movedCount: 0
		});
		expect(ctx.groups.deleteWithReassignment).toHaveBeenCalledWith(groupId, null);
		expect(await ctx.store.findOne('groups', 'other-org', { id: groupId })).toMatchObject({ name: 'Other' });
	});

	it('files a new Group last among its siblings unless the caller gives an order', async () => {
		const ctx = createTestContext();
		const orgId = ctx.auth.orgId;
		ctx.store.seed('groups', [
			{ id: groupId, organization_id: orgId, name: '1st Platoon', sort_order: 3, parent_id: null, depth: 1 },
			{ id: otherGroupId, organization_id: orgId, name: '2nd Platoon', sort_order: 5, parent_id: null, depth: 1 },
			{ id: memberId, organization_id: orgId, name: 'Alpha Team', sort_order: 9, parent_id: groupId, depth: 2 }
		]);
		const create = vi.fn(async (input: { name: string; sortOrder?: number; parentId?: string | null }) =>
			group(createdId, input.name, input.sortOrder ?? 0, input.parentId ?? null)
		);
		ctx.groups.create = create;

		await handleUseCaseRequest(_postConfig, ctx, { name: '3rd Platoon' }, () => ctx);
		await handleUseCaseRequest(_postConfig, ctx, { name: 'Bravo Team', parentId: groupId }, () => ctx);
		await handleUseCaseRequest(_postConfig, ctx, { name: 'Squad', parentId: otherGroupId }, () => ctx);
		await handleUseCaseRequest(_postConfig, ctx, { name: '4th Platoon', sortOrder: 2 }, () => ctx);

		expect(create.mock.calls.map(([input]) => [input.name, input.sortOrder, input.parentId ?? null])).toEqual([
			['3rd Platoon', 6, null],
			['Bravo Team', 10, groupId],
			['Squad', 0, otherGroupId],
			['4th Platoon', 2, null]
		]);
	});

	it('moves a Group to the parent it is given and refuses to move one under itself', async () => {
		const ctx = createTestContext({ auth: configurer });
		const moved = group(otherGroupId, '2nd Platoon', 0, groupId, 2);
		ctx.groups.move = vi.fn(async () => moved);

		await expect(
			handleUseCaseRequest(_patchConfig, ctx, { id: otherGroupId, parentId: groupId }, () => ctx)
		).resolves.toEqual(moved);
		expect(ctx.groups.move).toHaveBeenCalledWith(otherGroupId, groupId);
		await expect(
			handleUseCaseRequest(_patchConfig, ctx, { id: groupId, parentId: groupId }, () => ctx)
		).rejects.toMatchObject({
			status: 400,
			body: { message: 'A Group cannot move under one of its own sub-groups.' }
		});
		expect(ctx.groups.move).toHaveBeenCalledTimes(1);
	});

	it('deletes a Group into the chosen Group and refuses the Group itself as the destination', async () => {
		const ctx = createTestContext();
		ctx.groups.deleteWithReassignment = vi.fn(async () => 2);

		await expect(
			handleUseCaseRequest(_deleteConfig, ctx, { id: groupId, moveMembersTo: groupId }, () => ctx)
		).rejects.toMatchObject({ status: 400 });
		expect(ctx.groups.deleteWithReassignment).not.toHaveBeenCalled();
		await expect(
			handleUseCaseRequest(_deleteConfig, ctx, { id: groupId, moveMembersTo: otherGroupId }, () => ctx)
		).resolves.toEqual({ movedCount: 2 });
		expect(ctx.groups.deleteWithReassignment).toHaveBeenCalledWith(groupId, otherGroupId);
	});

	it('refuses deleting a Group responsible for Taskings, naming them, and changes nothing', async () => {
		const ctx = createTestContext({
			deletionReferences: {
				find: async (target) =>
					'groupId' in target && target.groupId === groupId
						? { taskingTitles: ['Provide four trauma-lane medics'], hiddenTaskings: 1 }
						: { taskingTitles: [], hiddenTaskings: 0 }
			}
		});
		ctx.store.seed('groups', [{ id: groupId, organization_id: ctx.auth.orgId, name: 'Alpha', sort_order: 0 }]);

		await expect(handleUseCaseRequest(_deleteConfig, ctx, { id: groupId }, () => ctx)).rejects.toMatchObject({
			status: 409,
			body: { message: expect.stringContaining('Provide four trauma-lane medics') }
		});
		expect(await ctx.store.findMany('groups', ctx.auth.orgId)).toMatchObject([{ id: groupId }]);
		expect(ctx.auditPort.events.filter((event) => event.action.startsWith('group.'))).toEqual([]);
	});

	it('rejects invalid names, order and delete IDs without a Group write', async () => {
		const ctx = createTestContext();
		for (const request of [
			() => handleUseCaseRequest(_postConfig, ctx, { name: '' }, () => ctx),
			() => handleUseCaseRequest(_postConfig, ctx, { name: 'A', sortOrder: 1.5 }, () => ctx),
			() => handleUseCaseRequest(_putConfig, ctx, { id: groupId, name: 'B'.repeat(101) }, () => ctx),
			() => handleUseCaseRequest(_deleteConfig, ctx, {}, () => ctx),
			() => handleUseCaseRequest(_deleteConfig, ctx, { id: 'not-a-uuid' }, () => ctx)
		]) {
			await expect(request()).rejects.toMatchObject({ status: 400 });
		}
		expect(await ctx.store.findMany('groups', ctx.auth.orgId)).toEqual([]);
	});

	it('denies Group mutations to a Personnel viewer', async () => {
		const ctx = createTestContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				canManageMembers: false,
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
		for (const run of [
			() => handleUseCaseRequest(_postConfig, ctx, { id: groupId, name: 'Denied' }, () => ctx),
			() => handleUseCaseRequest(_putConfig, ctx, { id: groupId, name: 'Denied' }, () => ctx),
			() => handleUseCaseRequest(_deleteConfig, ctx, { id: groupId, name: 'Denied' }, () => ctx)
		]) {
			await expect(run()).rejects.toMatchObject({
				status: 403
			});
		}
		expect(await ctx.store.findMany('groups', ctx.auth.orgId)).toEqual([]);
	});

	it('denies Group writes to a Group-scoped Personnel configurer, including its own Group', async () => {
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
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: [groupId] })
			}
		});
		ctx.store.seed('groups', [{ id: groupId, organization_id: ctx.auth.orgId, name: 'Alpha', sort_order: 0 }]);
		for (const run of [
			() => handleUseCaseRequest(_getConfig, ctx, undefined, () => ctx),
			() => handleUseCaseRequest(_postConfig, ctx, { name: 'Scoped Created' }, () => ctx),
			() => handleUseCaseRequest(_putConfig, ctx, { id: groupId, name: 'Scoped Renamed' }, () => ctx),
			() => handleUseCaseRequest(_patchConfig, ctx, { id: groupId, parentId: null }, () => ctx),
			() => handleUseCaseRequest(_deleteConfig, ctx, { id: groupId }, () => ctx)
		]) {
			await expect(run()).rejects.toMatchObject({ status: 403 });
		}
		expect(await ctx.store.findMany('groups', ctx.auth.orgId)).toMatchObject([{ id: groupId, name: 'Alpha' }]);
	});
});
