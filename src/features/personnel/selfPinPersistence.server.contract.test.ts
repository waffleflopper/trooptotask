import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '$lib/server/database';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseGroupPersistence } from './groupPersistence.server';
import { createSupabaseSelfPinPersistence } from './selfPinPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function userId(client: SupabaseClient) {
	const { data } = await client.auth.getUser();
	return data.user!.id;
}

async function pinsOrganization() {
	const orgId = await db.createOrganization();
	const member = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });
	const colleague = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });
	const memberId = await userId(member);
	const colleagueId = await userId(colleague);

	async function seedGroup(name: string, parentId: string | null = null) {
		const { id } = await must(
			db.service.from('groups').insert({ organization_id: orgId, name, parent_id: parentId }).select('id').single()
		);
		return id;
	}

	async function seedPins(userId: string, groupIds: string[], sortOrder = 0) {
		return must(
			db.service
				.from('user_pinned_groups')
				.insert(
					groupIds.map((group_id) => ({ organization_id: orgId, user_id: userId, group_id, sort_order: sortOrder }))
				)
				.select('id, group_id')
		);
	}

	return {
		orgId,
		memberId,
		colleagueId,
		member,
		pins: createSupabaseSelfPinPersistence(member, orgId, memberId),
		colleaguePins: createSupabaseSelfPinPersistence(colleague, orgId, colleagueId),
		seedGroup,
		seedPins,
		async pinned(user: string) {
			return (
				await must(
					db.service
						.from('user_pinned_groups')
						.select('group_id')
						.eq('organization_id', orgId)
						.eq('user_id', user)
						.order('group_id')
				)
			).map((row) => row.group_id);
		}
	};
}

describe('Self pins in Postgres', () => {
	it('pins a top-level Group with order zero unless told otherwise, and lists the pins by order', async () => {
		const org = await pinsOrganization();
		const [alpha, bravo, charlie] = [
			await org.seedGroup('Alpha'),
			await org.seedGroup('Bravo'),
			await org.seedGroup('Charlie')
		];

		const first = await org.pins.insert({ groupId: alpha });
		const second = await org.pins.insert({ groupId: bravo, sortOrder: -1 });
		await org.pins.insert({ groupId: charlie, sortOrder: 5 });

		expect(first).toEqual({ id: first.id, groupId: alpha, sortOrder: 0 });
		expect(second).toMatchObject({ groupId: bravo, sortOrder: -1 });
		expect(await org.pins.listGroupIds()).toEqual([bravo, alpha, charlie]);
	});

	it('lists only the Member’s own pins in their Organization, every pin past one page, tied orders by id', async () => {
		const org = await pinsOrganization();
		const other = await pinsOrganization();
		const groupIds = Array.from({ length: 1001 }, () => randomUUID());
		await must(
			db.service.from('groups').insert(
				groupIds.map((id, index) => ({
					id,
					organization_id: org.orgId,
					name: `Group ${String(index).padStart(4, '0')}`
				}))
			)
		);
		const mine = await org.seedPins(org.memberId, groupIds);
		await org.seedPins(org.colleagueId, groupIds.slice(0, 3));
		await other.seedPins(other.memberId, [await other.seedGroup('Foreign')]);

		expect(mine).toHaveLength(1001);
		const listed = await org.pins.listGroupIds();
		expect(listed).toHaveLength(1001);
		expect(listed).toEqual(mine.sort((a, b) => a.id.localeCompare(b.id)).map((pin) => pin.group_id));
		expect(await org.colleaguePins.listGroupIds()).toHaveLength(3);
		expect(await other.pins.listGroupIds()).toHaveLength(1);
	});

	it('refuses a pin that is a duplicate, on a Group below the top level, missing, foreign, or for another user', async () => {
		const org = await pinsOrganization();
		const other = await pinsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const squad = await org.seedGroup('Squad', alpha);
		const foreign = await other.seedGroup('Foreign');
		await org.pins.insert({ groupId: alpha });

		await expect(org.pins.insert({ groupId: alpha })).rejects.toThrow('duplicate key');
		await expect(org.pins.insert({ groupId: squad })).rejects.toThrow('Only top-level Groups can be pinned');
		await expect(org.pins.insert({ groupId: randomUUID() })).rejects.toThrow('foreign key');
		await expect(org.pins.insert({ groupId: foreign })).rejects.toThrow('foreign key');
		await expect(
			createSupabaseSelfPinPersistence(org.member, org.orgId, org.colleagueId).insert({
				groupId: await org.seedGroup('Bravo')
			})
		).rejects.toThrow('row-level security');
		expect(await org.pinned(org.memberId)).toEqual([alpha]);
		expect(await org.pinned(org.colleagueId)).toEqual([]);
	});

	it('refuses a pin to a Group-scoped member', async () => {
		const org = await pinsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const scoped = await db.signInMember(org.orgId, { lane: 'personnel', level: 'view', groupIds: [alpha] });
		const pins = createSupabaseSelfPinPersistence(scoped, org.orgId, await userId(scoped));

		await expect(pins.insert({ groupId: alpha })).rejects.toThrow('row-level security');
		expect(await pins.listGroupIds()).toEqual([]);
	});

	it('removes only the Member’s own pin for that Group, and says nothing about a pin that is not there', async () => {
		const org = await pinsOrganization();
		const alpha = await org.seedGroup('Alpha');
		const bravo = await org.seedGroup('Bravo');
		await org.pins.insert({ groupId: alpha });
		await org.pins.insert({ groupId: bravo });
		await org.colleaguePins.insert({ groupId: alpha });

		await org.pins.remove(alpha);
		await org.pins.remove(alpha);
		await org.pins.remove(randomUUID());

		expect(await org.pins.listGroupIds()).toEqual([bravo]);
		expect(await org.colleaguePins.listGroupIds()).toEqual([alpha]);
	});

	it('drops a pin when its Group moves below another Group', async () => {
		const org = await pinsOrganization();
		const manager = await db.signInMember(org.orgId, { lane: 'personnel', level: 'configure' });
		const groups = createSupabaseGroupPersistence(manager, org.orgId, { kind: 'organization' });
		const alpha = await org.seedGroup('Alpha');
		const bravo = await org.seedGroup('Bravo');
		await org.pins.insert({ groupId: alpha });
		await org.pins.insert({ groupId: bravo });

		await groups.move(bravo, alpha);

		expect(await org.pins.listGroupIds()).toEqual([alpha]);
	});
});
