import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '$lib/server/database';
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabasePersonnelLifecycleCommands } from './personnelLifecycleCommands.server';
import { createSupabasePersonnelRecordPersistence } from './personnelRecordPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const archivedAt = '2026-10-01T12:00:00.000Z';
const earlier = '2026-09-01T12:00:00.000Z';
const CONFIGURE_REQUIRED = { status: 403, message: 'Archiving or restoring Personnel requires configure access' };
const REVIEW_REFUSED = { status: 403, message: 'Deletion request review is not allowed' };

async function userId(client: SupabaseClient) {
	const { data } = await client.auth.getUser();
	return data.user!.id;
}

async function lifecycleOrganization() {
	const orgId = await db.createOrganization();
	const alpha = await seedGroup('Alpha');
	const bravo = await seedGroup('Bravo');
	const configurer = await db.signInMember(orgId, { lane: 'personnel', level: 'configure' });
	const operator = await db.signInMember(orgId, { lane: 'personnel', level: 'operate' });
	const admin = await db.signInMember(orgId, { lane: 'personnel', level: 'configure', role: 'admin' });
	const scoped = await db.signInMember(orgId, { lane: 'personnel', level: 'configure', groupIds: [alpha] });

	async function seedGroup(name: string) {
		const { id } = await must(db.service.from('groups').insert({ organization_id: orgId, name }).select('id').single());
		return id;
	}

	async function seedPerson(row: { group_id?: string | null; archived_at?: string | null } = {}) {
		const { id } = await must(
			db.service
				.from('personnel')
				.insert({
					organization_id: orgId,
					rank: 'SGT',
					first_name: 'Jamie',
					last_name: 'Smith',
					slug: `contract-${randomUUID()}`,
					...row
				})
				.select('id')
				.single()
		);
		return id;
	}

	async function seedFollowUp(personId: string, row: { archived_at?: string | null; status?: string } = {}) {
		const { id } = await must(
			db.service
				.from('personnel_follow_ups')
				.insert({
					organization_id: orgId,
					personnel_id: personId,
					title: 'Check in',
					created_by: 'Contract',
					...row
				})
				.select('id')
				.single()
		);
		return id;
	}

	async function seedRequest(personId: string, row: { status?: string; resource_id?: string } = {}) {
		const { id } = await must(
			db.service
				.from('deletion_requests')
				.insert({
					organization_id: orgId,
					requested_by: await userId(operator),
					requested_by_email: 'operator@example.test',
					resource_type: 'personnel',
					resource_id: personId,
					resource_description: 'SGT Smith',
					...row
				})
				.select('id')
				.single()
		);
		return id;
	}

	return {
		orgId,
		alpha,
		bravo,
		configurerCommands: createSupabasePersonnelLifecycleCommands(configurer, orgId),
		operatorCommands: createSupabasePersonnelLifecycleCommands(operator, orgId),
		adminCommands: createSupabasePersonnelLifecycleCommands(admin, orgId),
		configurerRecords: createSupabasePersonnelRecordPersistence(configurer, orgId),
		scopedCommands: createSupabasePersonnelLifecycleCommands(scoped, orgId),
		scopedRecords: createSupabasePersonnelRecordPersistence(
			scoped,
			orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [alpha] })
		),
		adminId: await userId(admin),
		seedPerson,
		seedFollowUp,
		seedRequest,
		async stored(id: string) {
			return must(db.service.from('personnel').select('archived_at').eq('id', id).maybeSingle());
		},
		async archivedAtOf(id: string) {
			const row = await must(db.service.from('personnel').select('archived_at').eq('id', id).single());
			return row.archived_at && new Date(row.archived_at).toISOString();
		},
		async followUp(id: string) {
			return must(db.service.from('personnel_follow_ups').select('status, archived_at').eq('id', id).single());
		},
		async request(id: string) {
			return must(db.service.from('deletion_requests').select('*').eq('id', id).single());
		}
	};
}

describe('Personnel archive in Postgres', () => {
	it('archives each distinct Person at the given instant, whatever the case of its id, and acknowledges them all', async () => {
		const org = await lifecycleOrganization();
		const [first, second, untouched] = [await org.seedPerson(), await org.seedPerson(), await org.seedPerson()];

		await org.configurerCommands.archive([first, second, first.toUpperCase()], archivedAt);

		expect(await org.archivedAtOf(first)).toBe(archivedAt);
		expect(await org.archivedAtOf(second)).toBe(archivedAt);
		expect(await org.archivedAtOf(untouched)).toBeNull();
		expect(await org.configurerRecords.findById(first)).toMatchObject({ archivedAt: expect.any(String) });
	});

	it('archives a Person again without moving the instant they were archived, and carries their open work with them', async () => {
		const org = await lifecycleOrganization();
		const id = await org.seedPerson();
		const open = await org.seedFollowUp(id);
		const done = await org.seedFollowUp(id, { status: 'completed' });

		await org.configurerCommands.archive([id], archivedAt);
		await org.configurerCommands.archive([id], '2026-11-01T00:00:00.000Z');

		expect(await org.archivedAtOf(id)).toBe(archivedAt);
		expect(await org.followUp(open)).toMatchObject({ status: 'archived' });
		expect(await org.followUp(done)).toEqual({ status: 'completed', archived_at: null });
	});

	it('archives all of the People or none, answering 404 for one that is missing, foreign or out of scope', async () => {
		const org = await lifecycleOrganization();
		const other = await lifecycleOrganization();
		const inside = await org.seedPerson({ group_id: org.alpha });
		const outside = await org.seedPerson({ group_id: org.bravo });
		const foreign = await other.seedPerson();

		for (const stranger of [randomUUID(), foreign]) {
			await expect(org.configurerCommands.archive([inside, stranger], archivedAt)).rejects.toMatchObject({
				status: 404,
				message: 'Personnel not found'
			});
		}
		await expect(org.scopedCommands.archive([inside, outside], archivedAt)).rejects.toMatchObject({ status: 404 });
		expect([
			await org.archivedAtOf(inside),
			await org.archivedAtOf(outside),
			await other.archivedAtOf(foreign)
		]).toEqual([null, null, null]);

		await org.scopedCommands.archive([inside], archivedAt);
		expect(await org.archivedAtOf(inside)).toBe(archivedAt);
		expect(await org.archivedAtOf(outside)).toBeNull();
	});

	it('refuses a member without configure access, and an empty list', async () => {
		const org = await lifecycleOrganization();
		const id = await org.seedPerson();

		await expect(org.operatorCommands.archive([id], archivedAt)).rejects.toMatchObject(CONFIGURE_REQUIRED);
		await expect(org.configurerCommands.archive([], archivedAt)).rejects.toThrow('needs Personnel');
		expect(await org.archivedAtOf(id)).toBeNull();
	});
});

describe('Personnel restore in Postgres', () => {
	it('restores an archived Person and the work archived with them, and says so', async () => {
		const org = await lifecycleOrganization();
		const id = await org.seedPerson();
		const withPerson = await org.seedFollowUp(id);
		const earlierWork = await org.seedFollowUp(id, { status: 'archived', archived_at: earlier });
		await org.configurerCommands.archive([id], archivedAt);

		expect(await org.configurerCommands.restore(id)).toBe(true);

		expect(await org.archivedAtOf(id)).toBeNull();
		expect(await org.followUp(withPerson)).toEqual({ status: 'open', archived_at: null });
		expect(await org.followUp(earlierWork)).toMatchObject({ status: 'archived' });
	});

	it('answers false for a Person who is not archived, again and again', async () => {
		const org = await lifecycleOrganization();
		const id = await org.seedPerson();
		await org.seedPerson({ archived_at: archivedAt });

		expect(await org.configurerCommands.restore(id)).toBe(false);
		await org.configurerCommands.archive([id], archivedAt);
		expect(await org.configurerCommands.restore(id)).toBe(true);
		expect(await org.configurerCommands.restore(id)).toBe(false);
		expect(await org.archivedAtOf(id)).toBeNull();
	});

	it('answers 404 for a missing, foreign or out-of-scope Person, and refuses an operator', async () => {
		const org = await lifecycleOrganization();
		const other = await lifecycleOrganization();
		const outside = await org.seedPerson({ group_id: org.bravo, archived_at: archivedAt });
		const mine = await org.seedPerson({ archived_at: archivedAt });
		const foreign = await other.seedPerson({ archived_at: archivedAt });

		for (const stranger of [randomUUID(), foreign]) {
			await expect(org.configurerCommands.restore(stranger)).rejects.toMatchObject({ status: 404 });
		}
		await expect(org.scopedCommands.restore(outside)).rejects.toMatchObject({ status: 404 });
		await expect(org.operatorCommands.restore(mine)).rejects.toMatchObject(CONFIGURE_REQUIRED);
		expect(await org.archivedAtOf(outside)).toBe(archivedAt);
		expect(await org.archivedAtOf(mine)).toBe(archivedAt);
		expect(await other.archivedAtOf(foreign)).toBe(archivedAt);
	});
});

describe('Personnel archive requests in Postgres', () => {
	it('archives the Person at the review time and marks the request approved by the reviewer', async () => {
		const org = await lifecycleOrganization();
		const id = await org.seedPerson();
		const requestId = await org.seedRequest(id);

		await org.adminCommands.approveArchiveRequest(requestId, id, archivedAt);

		expect(await org.archivedAtOf(id)).toBe(archivedAt);
		expect(await org.request(requestId)).toMatchObject({
			status: 'approved',
			reviewed_by: org.adminId,
			denial_reason: null
		});
		expect(new Date((await org.request(requestId)).reviewed_at!).toISOString()).toBe(archivedAt);
	});

	it('refuses a request that is not pending, belongs to another Person or Organization, or is missing', async () => {
		const org = await lifecycleOrganization();
		const other = await lifecycleOrganization();
		const id = await org.seedPerson();
		const someoneElse = await org.seedPerson();
		const foreign = await other.seedPerson();
		const denied = await org.seedRequest(id, { status: 'denied' });
		const pending = await org.seedRequest(id);
		const foreignRequest = await other.seedRequest(foreign);

		await expect(org.adminCommands.approveArchiveRequest(denied, id, archivedAt)).rejects.toMatchObject({
			status: 404,
			message: 'Pending deletion request not found'
		});
		for (const [requestId, personId] of [
			[pending, someoneElse],
			[randomUUID(), id],
			[foreignRequest, foreign]
		] as const) {
			await expect(org.adminCommands.approveArchiveRequest(requestId, personId, archivedAt)).rejects.toMatchObject({
				status: 404
			});
		}
		expect([
			await org.archivedAtOf(id),
			await org.archivedAtOf(someoneElse),
			await other.archivedAtOf(foreign)
		]).toEqual([null, null, null]);
		expect((await org.request(pending)).status).toBe('pending');
		expect((await org.request(denied)).status).toBe('denied');
	});

	it('refuses a reviewer who is not an Organization admin, even with configure access', async () => {
		const org = await lifecycleOrganization();
		const id = await org.seedPerson();
		const requestId = await org.seedRequest(id);

		await expect(org.configurerCommands.approveArchiveRequest(requestId, id, archivedAt)).rejects.toMatchObject(
			REVIEW_REFUSED
		);
		expect(await org.archivedAtOf(id)).toBeNull();
		expect(await org.request(requestId)).toMatchObject({ status: 'pending', reviewed_by: null });
	});
});
