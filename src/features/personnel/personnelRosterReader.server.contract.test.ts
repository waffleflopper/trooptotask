import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TablesInsert } from '$lib/server/database.types';
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabasePersonnelRosterReader } from './personnelRosterReader.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

type PersonRow = Omit<TablesInsert<'personnel'>, 'organization_id'>;

const person = (lastName: string, row: Partial<PersonRow> = {}): PersonRow => ({
	rank: 'SGT',
	first_name: 'Jamie',
	last_name: lastName,
	slug: `contract-${randomUUID()}`,
	...row
});

async function rosterOrganization() {
	const orgId = await db.createOrganization();
	const alpha = await seedGroup('Alpha');
	const bravo = await seedGroup('Bravo');
	const viewer = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });
	const scopedClient = await db.signInMember(orgId, { lane: 'personnel', level: 'view', groupIds: [alpha] });

	async function seedGroup(name: string) {
		const { id } = await must(db.service.from('groups').insert({ organization_id: orgId, name }).select('id').single());
		return id;
	}

	return {
		orgId,
		alpha,
		bravo,
		roster: createSupabasePersonnelRosterReader(viewer, orgId),
		scopedRoster: createSupabasePersonnelRosterReader(
			scopedClient,
			orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [alpha] })
		),
		emptyRoster: createSupabasePersonnelRosterReader(
			scopedClient,
			orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [] })
		),
		async seed(rows: PersonRow[]) {
			const saved = await must(
				db.service
					.from('personnel')
					.insert(rows.map((row) => ({ ...row, organization_id: orgId })))
					.select('id')
			);
			return saved.map(({ id }) => id);
		}
	};
}

describe('Personnel roster in Postgres', () => {
	it('lists active People by last name, first name and id, with their Group name, and none from another Organization', async () => {
		const org = await rosterOrganization();
		const other = await rosterOrganization();
		const [bravoSmith, alphaSmith, adams, retired] = await org.seed([
			person('Smith', { first_name: 'Zed', group_id: null }),
			person('Smith', { first_name: 'Amy', group_id: org.alpha }),
			person('Adams', { group_id: org.bravo }),
			person('Baker', { archived_at: '2026-01-01T00:00:00Z' })
		]);
		await other.seed([person('Adams')]);

		const listed = await org.roster.list();

		expect(listed.map((row) => row.id)).toEqual([adams, alphaSmith, bravoSmith]);
		expect(listed.map((row) => row.groupName)).toEqual(['Bravo', 'Alpha', '']);
		expect(listed[1]).toEqual({
			id: alphaSmith,
			slug: expect.any(String),
			rank: 'SGT',
			lastName: 'Smith',
			firstName: 'Amy',
			clinicRole: '',
			mos: '',
			ets: null,
			deros: null,
			groupId: org.alpha,
			groupName: 'Alpha',
			archivedAt: null
		});
		expect((await org.roster.list({ status: 'active' })).map((row) => row.id)).toEqual(listed.map((row) => row.id));
		expect((await org.roster.list({ status: 'archived' })).map((row) => row.id)).toEqual([retired]);
		expect((await org.roster.list({ status: 'all' })).map((row) => row.id)).toEqual([
			adams,
			retired,
			alphaSmith,
			bravoSmith
		]);
	});

	it('orders by name the way Postgres collates it, not by character code', async () => {
		const org = await rosterOrganization();
		await org.seed(
			['Zimmer', 'abbott', 'Adams', 'de la Cruz', 'Delgado', "O'Neil", 'Oneal'].map((name) => person(name))
		);

		expect((await org.roster.list()).map((row) => row.lastName)).toEqual([
			'abbott',
			'Adams',
			'de la Cruz',
			'Delgado',
			"O'Neil",
			'Oneal',
			'Zimmer'
		]);
	});

	it('lists archived People with the newest first, then by id', async () => {
		const org = await rosterOrganization();
		const [older, newest, tied] = await org.seed([
			person('Older', { archived_at: '2026-01-01T00:00:00Z' }),
			person('Newest', { archived_at: '2026-06-01T00:00:00Z' }),
			person('Tied', { archived_at: '2026-06-01T00:00:00Z' })
		]);

		const archived = await org.roster.list({ status: 'archived', order: 'archived-newest' });

		expect(archived.map((row) => row.id)).toEqual([...[newest, tied].sort(), older]);
	});

	it('lists every Person past one page, tied names in id order', async () => {
		const org = await rosterOrganization();
		const ids = await org.seed(Array.from({ length: 1001 }, () => person('Smith')));

		expect((await org.roster.list()).map((row) => row.id)).toEqual(ids.sort());
	});

	it('shows a Group-scoped member only the People in their Groups, and an empty scope nobody', async () => {
		const org = await rosterOrganization();
		const [inside, retiredInside] = await org.seed([
			person('Inside', { group_id: org.alpha, ets: '2026-11-20' }),
			person('Retired', { group_id: org.alpha, archived_at: '2026-01-01T00:00:00Z' }),
			person('Outside', { group_id: org.bravo, ets: '2026-11-20' }),
			person('Unassigned', { ets: '2026-11-20' }),
			person('OutsideRetired', { group_id: org.bravo, archived_at: '2025-01-01T00:00:00Z' })
		]);

		expect((await org.scopedRoster.list({ status: 'all' })).map((row) => row.lastName)).toEqual(['Inside', 'Retired']);
		expect((await org.scopedRoster.listLossCandidates()).map((row) => row.id)).toEqual([inside]);
		expect(await org.scopedRoster.countArchived()).toBe(1);
		expect(await org.scopedRoster.findOldestArchivedAt()).toEqual(expect.stringContaining('2026-01-01'));
		expect(retiredInside).toBeDefined();
		expect(await org.emptyRoster.list({ status: 'all' })).toEqual([]);
		expect(await org.emptyRoster.listLossCandidates()).toEqual([]);
		expect(await org.emptyRoster.countArchived()).toBe(0);
		expect(await org.emptyRoster.findOldestArchivedAt()).toBeNull();
	});

	it('counts the archived People and finds the oldest archive time in its own Organization', async () => {
		const org = await rosterOrganization();
		const other = await rosterOrganization();
		expect(await org.roster.countArchived()).toBe(0);
		expect(await org.roster.findOldestArchivedAt()).toBeNull();
		await org.seed([
			person('Active'),
			person('Recent', { archived_at: '2026-03-01T10:00:00Z' }),
			person('Oldest', { archived_at: '2024-11-02T03:00:00Z', group_id: org.bravo })
		]);
		await other.seed([person('Foreign', { archived_at: '2020-01-01T00:00:00Z' })]);

		expect(await org.roster.countArchived()).toBe(2);
		expect(new Date((await org.roster.findOldestArchivedAt())!).toISOString()).toBe('2024-11-02T03:00:00.000Z');
	});

	it('lists active People with a loss date, in id order, with the fields the loss window reads', async () => {
		const org = await rosterOrganization();
		const [withEts, withDeros, withBoth] = await org.seed([
			person('Kim', { ets: '2026-11-20', group_id: org.alpha }),
			person('Reed', { deros: '2027-03-02', group_id: org.bravo }),
			person('Both', { ets: '2026-12-01', deros: '2027-01-01' })
		]);
		await org.seed([person('Hale'), person('Gone', { ets: '2026-11-01', archived_at: '2026-01-01T00:00:00Z' })]);

		const candidates = await org.roster.listLossCandidates();

		expect(candidates.map((row) => row.id)).toEqual([withEts, withDeros, withBoth].sort());
		expect(candidates.find((row) => row.id === withEts)).toEqual({
			id: withEts,
			rank: 'SGT',
			lastName: 'Kim',
			ets: '2026-11-20',
			deros: null,
			groupId: org.alpha
		});
		expect(candidates.find((row) => row.id === withBoth)).toMatchObject({
			ets: '2026-12-01',
			deros: '2027-01-01',
			groupId: null
		});
	});
});
