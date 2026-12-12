import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import {
	GROUP_NAME_EXISTS_MESSAGE,
	GROUP_ORDER_CHANGED_MESSAGE,
	GROUP_PARENT_GONE_MESSAGE,
	GROUP_UNAVAILABLE_MESSAGE
} from './contracts';
import { createSupabaseGroupPersistence } from './groupPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const ORGANIZATION = { kind: 'organization' } as const;
const DEPTH_MESSAGE = 'Groups can nest at most three levels deep.';
const NOT_ALLOWED = { status: 403, message: 'You do not have permission to manage Groups' };

async function groupsOrganization() {
	const orgId = await db.createOrganization();
	const manager = await db.signInMember(orgId, { lane: 'personnel', level: 'configure' });
	const viewer = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });

	async function seedGroup(name: string, parentId: string | null = null, sortOrder = 0) {
		const { id } = await must(
			db.service
				.from('groups')
				.insert({ organization_id: orgId, name, parent_id: parentId, sort_order: sortOrder })
				.select('id')
				.single()
		);
		return id;
	}

	async function seedPeople(count: number, groupId: string | null, archivedAt: string | null = null) {
		await must(
			db.service.from('personnel').insert(
				Array.from({ length: count }, (_, index) => ({
					organization_id: orgId,
					rank: 'SGT',
					first_name: 'Contract',
					last_name: `Member ${index}`,
					slug: `contract-${randomUUID()}`,
					group_id: groupId,
					archived_at: archivedAt
				}))
			)
		);
	}

	return {
		orgId,
		groups: createSupabaseGroupPersistence(manager, orgId, ORGANIZATION),
		viewerGroups: createSupabaseGroupPersistence(viewer, orgId, ORGANIZATION),
		seedGroup,
		seedPeople,
		async stored() {
			return must(
				db.service
					.from('groups')
					.select('id, name, sort_order, parent_id, depth')
					.eq('organization_id', orgId)
					.order('name')
			);
		},
		async storedPeople(groupId: string | null) {
			const query = db.service.from('personnel').select('id').eq('organization_id', orgId);
			return (await must(groupId ? query.eq('group_id', groupId) : query.is('group_id', null))).length;
		}
	};
}

describe('Group catalog in Postgres', () => {
	it('creates a Group at the top level and under a parent, with the depth Postgres computes', async () => {
		const org = await groupsOrganization();

		const alpha = await org.groups.create({ name: 'Alpha' });
		const squad = await org.groups.create({ name: 'Squad', sortOrder: 3, parentId: alpha.id });
		const team = await org.groups.create({ name: 'Team', parentId: squad.id });
		const secondAlpha = await org.groups.create({ name: 'Alpha', parentId: squad.id });

		expect(alpha).toEqual({ id: alpha.id, name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 });
		expect(squad).toEqual({ id: squad.id, name: 'Squad', sortOrder: 3, parentId: alpha.id, depth: 2 });
		expect(team).toMatchObject({ parentId: squad.id, depth: 3 });
		expect(secondAlpha).toMatchObject({ name: 'Alpha', parentId: squad.id, depth: 3 });
		expect(await org.groups.listCatalog()).toEqual([alpha, team, secondAlpha, squad].sort(byOrderNameId));
	});

	it('refuses a sibling name that is taken, a path separator, a fourth level and a missing parent', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const team = await org.seedGroup('Team', squad);
		const foreignParent = await other.seedGroup('Foreign');

		await expect(org.groups.create({ name: 'Alpha' })).rejects.toMatchObject({
			status: 409,
			message: GROUP_NAME_EXISTS_MESSAGE
		});
		await expect(org.groups.create({ name: 'Squad', parentId: alpha })).rejects.toMatchObject({ status: 409 });
		await expect(org.groups.create({ name: 'Alpha / Bravo' })).rejects.toMatchObject({
			status: 400,
			message: 'Group names cannot contain " / ".'
		});
		await expect(org.groups.create({ name: 'Fourth', parentId: team })).rejects.toMatchObject({
			status: 400,
			message: DEPTH_MESSAGE
		});
		for (const parentId of [randomUUID(), foreignParent]) {
			await expect(org.groups.create({ name: 'Orphan', parentId })).rejects.toMatchObject({
				status: 400,
				message: GROUP_PARENT_GONE_MESSAGE
			});
		}
		expect((await org.stored()).map((group) => group.name)).toEqual(['Alpha', 'Squad', 'Team']);
		expect(await org.groups.create({ name: 'Alpha', parentId: squad })).toMatchObject({ depth: 3 });
	});

	it('refuses to create a Group for a viewer and for a Group-scoped configurer', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const scoped = createSupabaseGroupPersistence(
			await db.signInMember(org.orgId, { lane: 'personnel', level: 'configure', groupIds: [alpha] }),
			org.orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [alpha] })
		);

		for (const groups of [org.viewerGroups, scoped]) {
			await expect(groups.create({ name: 'Bravo' })).rejects.toThrow('row-level security');
			await expect(groups.create({ name: 'Squad', parentId: alpha })).rejects.toThrow('row-level security');
		}
		expect((await org.stored()).map((group) => group.name)).toEqual(['Alpha']);
	});

	it('lists every Group past one page by order, name and id, and none from another Organization', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		await must(
			db.service.from('groups').insert(
				Array.from({ length: 1001 }, (_, index) => ({
					organization_id: org.orgId,
					name: `Group ${String(index).padStart(4, '0')}`,
					sort_order: index < 500 ? 1 : 0
				}))
			)
		);
		await other.seedGroup('Foreign');

		const listed = await org.groups.listCatalog();

		expect(listed).toHaveLength(1001);
		expect(listed.map((group) => group.name)).toEqual(
			Array.from({ length: 1001 }, (_, index) => index)
				.sort((a, b) => Number(a < 500) - Number(b < 500) || a - b)
				.map((index) => `Group ${String(index).padStart(4, '0')}`)
		);
	});

	it('shows a Group-scoped member their Groups and sub-groups, and nothing outside them', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const bravo = await org.seedGroup('Bravo');
		const other = await groupsOrganization();
		const foreign = await other.seedGroup('Foreign');
		const member = await db.signInMember(org.orgId, { lane: 'personnel', level: 'view', groupIds: [alpha] });
		const scoped = createSupabaseGroupPersistence(
			member,
			org.orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [alpha] }, [alpha, squad])
		);

		expect((await scoped.listCatalog()).map((group) => group.id)).toEqual([alpha, squad]);
		expect(await scoped.findReference(squad)).toEqual({ id: squad });
		for (const hidden of [bravo, foreign, randomUUID()]) expect(await scoped.findReference(hidden)).toBeNull();

		const wide = createSupabaseGroupPersistence(
			member,
			org.orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [alpha, bravo] }, [alpha, squad, bravo])
		);
		expect((await wide.listCatalog()).map((group) => group.id)).toEqual([alpha, squad]);
		expect(await wide.findReference(bravo)).toBeNull();

		const empty = createSupabaseGroupPersistence(
			member,
			org.orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [] })
		);
		expect([await empty.listCatalog(), await empty.findReference(alpha)]).toEqual([[], null]);
	});

	it('finds a Group reference in its own Organization only', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const foreign = await other.seedGroup('Foreign');

		expect(await org.groups.findReference(alpha)).toEqual({ id: alpha });
		expect(await org.groups.findReference(foreign)).toBeNull();
		expect(await org.groups.findReference(randomUUID())).toBeNull();
	});
});

describe('Group rename in Postgres', () => {
	it('renames a Group, trimming the name, and answers the same name without a change', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha', null, 4);
		const squad = await org.seedGroup('Squad', alpha);

		expect(await org.groups.rename(alpha, '  Weapons  ')).toEqual({
			id: alpha,
			name: 'Weapons',
			sortOrder: 4,
			parentId: null,
			depth: 1
		});
		expect(await org.groups.rename(alpha, 'Weapons')).toMatchObject({ id: alpha, name: 'Weapons' });
		expect(await org.groups.rename(squad, 'Weapons')).toMatchObject({ id: squad, name: 'Weapons', depth: 2 });
	});

	it('refuses a taken sibling name, a path separator and a name outside 1 to 100 characters', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		await org.seedGroup('Bravo');

		await expect(org.groups.rename(alpha, 'Bravo')).rejects.toMatchObject({
			status: 409,
			message: GROUP_NAME_EXISTS_MESSAGE
		});
		for (const name of ['A / B', '', '   ', 'x'.repeat(101)]) {
			await expect(org.groups.rename(alpha, name), name).rejects.toMatchObject({
				status: 400,
				message: 'Invalid Group change'
			});
		}
		expect(await org.groups.rename(alpha, 'x'.repeat(100))).toMatchObject({ name: 'x'.repeat(100) });
		expect((await org.stored()).map((group) => group.name).sort()).toEqual(['Bravo', 'x'.repeat(100)]);
	});

	it('answers 404 for a missing or foreign Group and refuses a viewer', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const foreign = await other.seedGroup('Foreign');

		for (const id of [randomUUID(), foreign]) {
			await expect(org.groups.rename(id, 'Lost')).rejects.toMatchObject({
				status: 404,
				message: GROUP_UNAVAILABLE_MESSAGE
			});
		}
		await expect(org.viewerGroups.rename(alpha, 'Lost')).rejects.toMatchObject(NOT_ALLOWED);
		expect((await org.stored()).map((group) => group.name)).toEqual(['Alpha']);
		expect((await other.stored()).map((group) => group.name)).toEqual(['Foreign']);
	});
});

describe('Group order in Postgres', () => {
	it('saves a new order among top-level Groups and among the sub-groups of one parent', async () => {
		const org = await groupsOrganization();
		const [alpha, bravo, charlie] = [
			await org.seedGroup('Alpha', null, 0),
			await org.seedGroup('Bravo', null, 1),
			await org.seedGroup('Charlie', null, 2)
		];
		const [one, two] = [await org.seedGroup('One', alpha, 0), await org.seedGroup('Two', alpha, 1)];

		await org.groups.setOrder([charlie, alpha, bravo], [alpha, bravo, charlie]);
		await org.groups.setOrder([two, one], [one, two], alpha);

		expect(Object.fromEntries((await org.groups.listCatalog()).map((group) => [group.id, group.sortOrder]))).toEqual({
			[charlie]: 0,
			[alpha]: 1,
			[bravo]: 2,
			[two]: 0,
			[one]: 1
		});
	});

	it('accepts the order that is already saved, even when it is stale, and an empty order for no Groups', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha', null, 0);
		const bravo = await org.seedGroup('Bravo', null, 1);

		await org.groups.setOrder([alpha, bravo], [bravo, alpha]);
		await org.groups.setOrder([], [], alpha);

		expect((await org.groups.listCatalog()).map((group) => group.id)).toEqual([alpha, bravo]);
	});

	it('refuses an order built on a list that changed, and an order that does not name every Group once', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha', null, 0);
		const bravo = await org.seedGroup('Bravo', null, 1);
		const charlie = await org.seedGroup('Charlie', null, 2);

		await expect(org.groups.setOrder([charlie, bravo, alpha], [alpha, charlie, bravo])).rejects.toMatchObject({
			status: 409,
			message: GROUP_ORDER_CHANGED_MESSAGE
		});
		for (const ids of [
			[alpha, bravo],
			[alpha, bravo, charlie, charlie],
			[alpha, bravo, randomUUID()]
		]) {
			await expect(org.groups.setOrder(ids, [alpha, bravo, charlie])).rejects.toMatchObject({
				status: 400,
				message: 'Invalid Group change'
			});
		}
		expect((await org.groups.listCatalog()).map((group) => group.id)).toEqual([alpha, bravo, charlie]);
	});

	it('refuses a viewer', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha', null, 0);
		const bravo = await org.seedGroup('Bravo', null, 1);

		await expect(org.viewerGroups.setOrder([bravo, alpha], [alpha, bravo])).rejects.toMatchObject(NOT_ALLOWED);
		expect((await org.groups.listCatalog()).map((group) => group.id)).toEqual([alpha, bravo]);
	});
});

describe('Group moves in Postgres', () => {
	it('moves a Group with its sub-groups to the end of its new siblings and recomputes their depth', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const bravo = await org.seedGroup('Bravo', null, 5);
		const squad = await org.seedGroup('Squad', alpha, 2);
		const team = await org.seedGroup('Team', squad);
		const existing = await org.seedGroup('Existing', bravo, 7);

		const moved = await org.groups.move(squad, bravo);

		expect(moved).toEqual({ id: squad, name: 'Squad', sortOrder: 8, parentId: bravo, depth: 2 });
		expect((await org.groups.listCatalog()).find((group) => group.id === team)).toMatchObject({
			parentId: squad,
			depth: 3
		});
		expect(await org.groups.move(squad, null)).toEqual({
			id: squad,
			name: 'Squad',
			sortOrder: 6,
			parentId: null,
			depth: 1
		});
		expect((await org.groups.listCatalog()).find((group) => group.id === team)).toMatchObject({ depth: 2 });
		expect((await org.groups.listCatalog()).find((group) => group.id === existing)).toMatchObject({ depth: 2 });
	});

	it('refuses a move under the Group itself or one of its sub-groups, past three levels, or onto a taken name', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const team = await org.seedGroup('Team', squad);
		const bravo = await org.seedGroup('Bravo');
		const deep = await org.seedGroup('Deep', await org.seedGroup('Middle', bravo));
		const taken = await org.seedGroup('Squad', bravo);

		for (const parentId of [alpha, team]) {
			await expect(org.groups.move(alpha, parentId)).rejects.toMatchObject({
				status: 400,
				message: 'A Group cannot move under one of its own sub-groups.'
			});
		}
		await expect(org.groups.move(squad, deep)).rejects.toMatchObject({ status: 400, message: DEPTH_MESSAGE });
		await expect(org.groups.move(alpha, deep)).rejects.toMatchObject({ status: 400, message: DEPTH_MESSAGE });
		await expect(org.groups.move(squad, bravo)).rejects.toMatchObject({
			status: 409,
			message: GROUP_NAME_EXISTS_MESSAGE
		});
		expect(taken).toBeDefined();
		expect((await org.groups.listCatalog()).find((group) => group.id === team)).toMatchObject({
			parentId: squad,
			depth: 3
		});
	});

	it('answers 404 for a missing or foreign Group, 400 for a missing parent, and refuses a viewer', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const foreign = await other.seedGroup('Foreign');

		for (const id of [randomUUID(), foreign]) {
			await expect(org.groups.move(id, null)).rejects.toMatchObject({
				status: 404,
				message: GROUP_UNAVAILABLE_MESSAGE
			});
		}
		for (const parentId of [randomUUID(), foreign]) {
			await expect(org.groups.move(alpha, parentId)).rejects.toMatchObject({
				status: 400,
				message: GROUP_PARENT_GONE_MESSAGE
			});
		}
		await expect(org.viewerGroups.move(alpha, null)).rejects.toMatchObject(NOT_ALLOWED);
		expect(await org.stored()).toEqual([{ id: alpha, name: 'Alpha', sort_order: 0, parent_id: null, depth: 1 }]);
	});
});

describe('Group deletion in Postgres', () => {
	it('moves the People of the Group and its sub-groups to another Group and removes them all', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const bravo = await org.seedGroup('Bravo');
		await org.seedPeople(2, alpha);
		await org.seedPeople(1, squad);
		await org.seedPeople(1, squad, '2026-01-01T00:00:00Z');
		await org.seedPeople(1, bravo);

		expect(await org.groups.deleteWithReassignment(alpha, bravo)).toBe(4);

		expect((await org.stored()).map((group) => group.id)).toEqual([bravo]);
		expect(await org.storedPeople(bravo)).toBe(5);
		expect(await org.storedPeople(null)).toBe(0);
	});

	it('leaves the People of a deleted Group without a Group, and drops its pins', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const bravo = await org.seedGroup('Bravo');
		await org.seedPeople(3, alpha);
		const pinner = await db.signInMember(org.orgId, { lane: 'personnel', level: 'view' });
		const { data: user } = await pinner.auth.getUser();
		await must(
			db.service.from('user_pinned_groups').insert(
				[alpha, bravo].map((group_id) => ({
					organization_id: org.orgId,
					user_id: user.user!.id,
					group_id
				}))
			)
		);

		expect(await org.groups.deleteWithReassignment(alpha, null)).toBe(3);

		expect(await org.storedPeople(null)).toBe(3);
		expect(
			(await must(db.service.from('user_pinned_groups').select('group_id').eq('organization_id', org.orgId))).map(
				(pin) => pin.group_id
			)
		).toEqual([bravo]);
	});

	it('counts nobody for a Group that holds no one', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');

		expect(await org.groups.deleteWithReassignment(alpha, null)).toBe(0);
		expect(await org.stored()).toEqual([]);
	});

	it('refuses to move the People into the Group itself or its sub-groups, and answers 404 for missing Groups', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const foreign = await other.seedGroup('Foreign');
		await org.seedPeople(2, squad);

		for (const target of [alpha, squad]) {
			await expect(org.groups.deleteWithReassignment(alpha, target)).rejects.toMatchObject({
				status: 400,
				message: 'Invalid Group change'
			});
		}
		for (const [id, target] of [
			[randomUUID(), null],
			[foreign, null],
			[alpha, randomUUID()],
			[alpha, foreign]
		] as const) {
			await expect(org.groups.deleteWithReassignment(id, target)).rejects.toMatchObject({
				status: 404,
				message: GROUP_UNAVAILABLE_MESSAGE
			});
		}
		expect((await org.stored()).map((group) => group.id).sort()).toEqual([alpha, squad].sort());
		expect(await org.storedPeople(squad)).toBe(2);
		expect((await other.stored()).map((group) => group.id)).toEqual([foreign]);
	});

	it('refuses a viewer', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		await org.seedPeople(1, alpha);

		await expect(org.viewerGroups.deleteWithReassignment(alpha, null)).rejects.toMatchObject(NOT_ALLOWED);
		expect(await org.storedPeople(alpha)).toBe(1);
	});
});

describe('Group member counts in Postgres', () => {
	it('counts the active People directly in each Group, past one page, in its own Organization only', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const bravo = await org.seedGroup('Bravo');
		const foreign = await other.seedGroup('Foreign');
		await org.seedPeople(1001, alpha);
		await org.seedPeople(2, squad);
		await org.seedPeople(1, squad, '2026-01-01T00:00:00Z');
		await org.seedPeople(3, null);
		await other.seedPeople(4, foreign);

		expect(await org.groups.countActiveMembers()).toEqual(
			new Map([
				[alpha, 1001],
				[squad, 2]
			])
		);
		expect((await org.groups.countActiveMembers()).has(bravo)).toBe(false);
	});

	it('counts the archived People in the Groups it is given, and none when it is given none', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const bravo = await org.seedGroup('Bravo');
		const foreign = await other.seedGroup('Foreign');
		await org.seedPeople(2, alpha, '2026-01-01T00:00:00Z');
		await org.seedPeople(1, squad, '2026-01-01T00:00:00Z');
		await org.seedPeople(1, squad);
		await org.seedPeople(5, bravo, '2026-01-01T00:00:00Z');
		await other.seedPeople(3, foreign, '2026-01-01T00:00:00Z');

		expect(await org.groups.countArchivedMembers([alpha, squad])).toBe(3);
		expect(await org.groups.countArchivedMembers([alpha, foreign])).toBe(2);
		expect(await org.groups.countArchivedMembers([])).toBe(0);
	});

	it('counts only the People in the Groups a Group-scoped member can see', async () => {
		const org = await groupsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const bravo = await org.seedGroup('Bravo');
		await org.seedPeople(2, alpha);
		await org.seedPeople(1, squad);
		await org.seedPeople(4, bravo);
		await org.seedPeople(1, squad, '2026-01-01T00:00:00Z');
		await org.seedPeople(1, bravo, '2026-01-01T00:00:00Z');
		const scoped = createSupabaseGroupPersistence(
			await db.signInMember(org.orgId, { lane: 'personnel', level: 'view', groupIds: [alpha] }),
			org.orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [alpha] }, [alpha, squad])
		);

		expect(await scoped.countActiveMembers()).toEqual(
			new Map([
				[alpha, 2],
				[squad, 1]
			])
		);
		expect(await scoped.countArchivedMembers([alpha, squad, bravo])).toBe(1);
	});
});

function byOrderNameId(
	a: { sortOrder: number; name: string; id: string },
	b: { sortOrder: number; name: string; id: string }
) {
	return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

describe('Groups of a member who belongs to two Organizations', () => {
	it('binds every read and write to the Organization the adapter was made for', async () => {
		const org = await groupsOrganization();
		const other = await groupsOrganization();
		const both = await db.signInMember([org.orgId, other.orgId], { lane: 'personnel', level: 'configure' });
		const groups = createSupabaseGroupPersistence(both, org.orgId, ORGANIZATION);
		const mine = await org.seedGroup('Mine');
		const foreign = await other.seedGroup('Foreign');
		await other.seedPeople(2, foreign);
		await other.seedPeople(1, foreign, '2026-01-01T00:00:00+00:00');

		expect((await groups.listCatalog()).map((group) => group.id)).toEqual([mine]);
		expect(await groups.findReference(foreign)).toBeNull();
		expect(await groups.countActiveMembers()).toEqual(new Map());
		expect(await groups.countArchivedMembers([foreign])).toBe(0);
		await expect(groups.rename(foreign, 'Renamed')).rejects.toMatchObject({ status: 404 });
		await expect(groups.move(foreign, null)).rejects.toMatchObject({ status: 404 });
		await expect(groups.deleteWithReassignment(foreign, null)).rejects.toMatchObject({ status: 404 });

		expect(await other.stored()).toMatchObject([{ id: foreign, name: 'Foreign' }]);
		expect(await other.storedPeople(foreign)).toBe(3);
	});
});
