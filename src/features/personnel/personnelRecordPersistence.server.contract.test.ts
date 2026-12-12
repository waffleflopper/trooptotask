import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TablesInsert } from '$lib/server/database.types';
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { PersonnelInsert } from './contracts';
import { createSupabasePersonnelRecordPersistence } from './personnelRecordPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

type PersonRow = Omit<TablesInsert<'personnel'>, 'organization_id'>;

const archivedAt = '2026-01-01T00:00:00+00:00';
const smith: PersonRow = {
	rank: 'SGT',
	first_name: 'Jamie',
	last_name: 'Smith',
	slug: 'smith-jamie',
	clinic_role: 'Medic',
	ets: '2027-01-01'
};

function newPerson(slug: string, lastName = 'Rivera'): PersonnelInsert {
	return { rank: 'PFC', lastName, firstName: 'Monica', clinicRole: 'Medic', slug };
}

async function recordsOrganization() {
	const orgId = await db.createOrganization();
	const [alpha, bravo] = await Promise.all(['Alpha', 'Bravo'].map((name) => seedGroup(orgId, name)));
	const operator = await db.signInMember(orgId, { lane: 'personnel', level: 'operate' });
	const configurer = await db.signInMember(orgId, { lane: 'personnel', level: 'configure' });
	const viewer = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });
	const scopedClient = await db.signInMember(orgId, { lane: 'personnel', level: 'operate', groupIds: [alpha] });

	async function seed(rows: Array<Partial<PersonRow>>) {
		const saved = await must(
			db.service
				.from('personnel')
				.insert(
					rows.map((row, index) => ({
						...smith,
						slug: `person-${randomUUID()}-${index}`,
						...row,
						organization_id: orgId
					}))
				)
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	return {
		orgId,
		alpha,
		bravo,
		operatorRecords: createSupabasePersonnelRecordPersistence(operator, orgId),
		configurerRecords: createSupabasePersonnelRecordPersistence(configurer, orgId),
		viewerRecords: createSupabasePersonnelRecordPersistence(viewer, orgId),
		scopedRecords: createSupabasePersonnelRecordPersistence(
			scopedClient,
			orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [alpha] })
		),
		seed,
		async seedOne(row: Partial<PersonRow> = {}) {
			const [id] = await seed([row]);
			return id;
		},
		async stored(id: string) {
			return must(db.service.from('personnel').select('*').eq('id', id).maybeSingle());
		},
		async count() {
			return (await must(db.service.from('personnel').select('id').eq('organization_id', orgId))).length;
		}
	};
}

async function seedGroup(orgId: string, name: string) {
	const { id } = await must(db.service.from('groups').insert({ organization_id: orgId, name }).select('id').single());
	return id;
}

describe('Personnel records in Postgres', () => {
	it('finds a Person by id or slug, with the Group name Postgres joins, and nobody from another Organization', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const [assigned, unassigned, gone] = await org.seed([
			{ ...smith, slug: 'smith-jamie', group_id: org.alpha },
			{ ...smith, slug: 'unassigned', group_id: null },
			{ ...smith, slug: 'gone', archived_at: archivedAt, group_id: org.bravo }
		]);
		const foreign = await other.seedOne({ slug: 'smith-jamie' });

		expect(await org.operatorRecords.findBySlug('smith-jamie')).toEqual({
			id: assigned,
			slug: 'smith-jamie',
			rank: 'SGT',
			lastName: 'Smith',
			firstName: 'Jamie',
			clinicRole: 'Medic',
			mos: '',
			ets: '2027-01-01',
			deros: null,
			groupId: org.alpha,
			groupName: 'Alpha',
			archivedAt: null
		});
		expect(await org.operatorRecords.findById(unassigned)).toMatchObject({ groupId: null, groupName: '' });
		expect(await org.operatorRecords.findById(gone)).toMatchObject({ groupName: 'Bravo' });
		expect((await org.operatorRecords.findById(gone))?.archivedAt).toEqual(expect.any(String));
		expect(await org.operatorRecords.findById(foreign)).toBeNull();
		expect(await org.operatorRecords.findById(randomUUID())).toBeNull();
		expect(await org.operatorRecords.findBySlug('nobody')).toBeNull();
		expect((await other.operatorRecords.findBySlug('smith-jamie'))?.id).toBe(foreign);
	});

	it('reads the references a write needs, and nothing for a missing or foreign Person', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const [active, retired, unassigned] = await org.seed([
			{ group_id: org.alpha },
			{ rank: 'CPL', last_name: 'Old', group_id: org.bravo, archived_at: archivedAt },
			{ group_id: null }
		]);
		const foreign = await other.seedOne();

		expect(await org.operatorRecords.findWriteReference(active)).toEqual({
			rank: 'SGT',
			firstName: 'Jamie',
			lastName: 'Smith',
			groupId: org.alpha,
			archivedAt: null
		});
		expect((await org.operatorRecords.findWriteReference(retired))?.archivedAt).toEqual(expect.any(String));
		expect(await org.operatorRecords.findGroupReference(active)).toEqual({ groupId: org.alpha });
		expect(await org.operatorRecords.findGroupReference(unassigned)).toEqual({ groupId: null });
		for (const id of [foreign, randomUUID()]) {
			expect(await org.operatorRecords.findWriteReference(id)).toBeNull();
			expect(await org.operatorRecords.findGroupReference(id)).toBeNull();
		}

		const candidates = await org.operatorRecords.listArchiveCandidates([
			active,
			retired,
			active,
			foreign,
			randomUUID()
		]);
		expect(candidates.map((candidate) => candidate.id).sort()).toEqual([active, retired].sort());
		expect(candidates.find((candidate) => candidate.id === retired)).toMatchObject({
			rank: 'CPL',
			lastName: 'Old',
			groupId: org.bravo
		});
		expect(await org.operatorRecords.listArchiveCandidates([])).toEqual([]);
		expect(await org.operatorRecords.findDisplayNamesByIds([active, retired, foreign, randomUUID()])).toEqual(
			new Map([
				[active, 'SGT Smith'],
				[retired, 'CPL Old']
			])
		);
		expect(await org.operatorRecords.findDisplayNamesByIds([])).toEqual(new Map());
	});

	it('limits a Group-scoped member to the People in their Groups', async () => {
		const org = await recordsOrganization();
		const [inside, outside, unassigned, retired] = await org.seed([
			{ slug: 'inside', group_id: org.alpha, rank: 'SGT' },
			{ slug: 'outside', group_id: org.bravo, rank: 'SSG' },
			{ slug: 'unassigned', group_id: null, rank: 'CPL' },
			{ slug: 'retired', group_id: org.alpha, rank: 'PFC', archived_at: archivedAt }
		]);
		const { scopedRecords } = org;

		expect(await scopedRecords.findById(inside)).toMatchObject({ id: inside, groupName: 'Alpha' });
		for (const id of [outside, unassigned]) {
			expect(await scopedRecords.findById(id)).toBeNull();
			expect(await scopedRecords.findWriteReference(id)).toBeNull();
			expect(await scopedRecords.findGroupReference(id)).toBeNull();
		}
		expect(await scopedRecords.findBySlug('outside')).toBeNull();
		expect(
			(await scopedRecords.listArchiveCandidates([inside, outside, unassigned, retired])).map((row) => row.id).sort()
		).toEqual([inside, retired].sort());
		expect((await scopedRecords.listImportSlugs()).map((row) => row.slug).sort()).toEqual(['inside', 'retired']);
		expect((await scopedRecords.listSlugCandidates('')).map((row) => row.slug).sort()).toEqual(['inside', 'retired']);
		expect((await scopedRecords.listRankReferences()).map((row) => row.rank).sort()).toEqual(['PFC', 'SGT']);
		expect((await scopedRecords.listBackfillCandidates()).map((row) => row.id)).toEqual([inside]);
		expect(await scopedRecords.findDisplayNamesByIds([inside, outside, retired])).toEqual(
			new Map([
				[inside, 'SGT Smith'],
				[retired, 'PFC Smith']
			])
		);

		const none = createSupabasePersonnelRecordPersistence(
			await db.signInMember(org.orgId, { lane: 'personnel', level: 'operate', groupIds: [org.alpha] }),
			org.orgId,
			groupCoverageForTest({ kind: 'groups', groupIds: [] })
		);
		expect([await none.findById(inside), await none.listImportSlugs(), await none.listBackfillCandidates()]).toEqual([
			null,
			[],
			[]
		]);
	});

	it('lists slugs by prefix, ranks, and active People for a date backfill, every row past one page', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		await org.seed([
			...Array.from({ length: 1001 }, (_, index) => ({
				slug: `bulk-${String(index).padStart(4, '0')}`,
				ets: index === 0 ? null : '2027-01-01',
				deros: index === 1 ? '2028-02-02' : null
			})),
			{ slug: 'bulk-retired', archived_at: archivedAt },
			{ slug: 'other-name' }
		]);
		await other.seed([{ slug: 'bulk-foreign' }]);

		const candidates = await org.operatorRecords.listSlugCandidates('bulk-');
		expect(candidates).toHaveLength(1002);
		expect(candidates.map((row) => row.id)).toEqual([...candidates.map((row) => row.id)].sort());
		expect((await org.operatorRecords.listSlugCandidates('BULK-0000')).map((row) => row.slug)).toEqual(['bulk-0000']);
		expect(await org.operatorRecords.listImportSlugs()).toHaveLength(1003);
		expect(await org.operatorRecords.listRankReferences()).toHaveLength(1003);
		const backfill = await org.operatorRecords.listBackfillCandidates();
		expect(backfill).toHaveLength(1002);
		expect(backfill.find((row) => row.deros === '2028-02-02')).toMatchObject({
			rank: 'SGT',
			firstName: 'Jamie',
			lastName: 'Smith',
			ets: '2027-01-01',
			groupId: null
		});
	});

	it('creates one Person or many, with defaults, and joins the Group name', async () => {
		const org = await recordsOrganization();

		const created = await org.operatorRecords.create(newPerson('rivera-monica'));
		const [grouped, second] = await org.operatorRecords.createMany([
			{ ...newPerson('rivera-monica-2'), groupId: org.alpha, mos: '68W', ets: '2027-03-04', deros: '2028-04-05' },
			newPerson('chen-lee', 'Chen')
		]);

		expect(created).toEqual({
			id: created.id,
			slug: 'rivera-monica',
			rank: 'PFC',
			lastName: 'Rivera',
			firstName: 'Monica',
			clinicRole: 'Medic',
			mos: '',
			ets: null,
			deros: null,
			groupId: null,
			groupName: '',
			archivedAt: null
		});
		expect(grouped).toMatchObject({
			slug: 'rivera-monica-2',
			mos: '68W',
			ets: '2027-03-04',
			deros: '2028-04-05',
			groupId: org.alpha,
			groupName: 'Alpha'
		});
		expect(second).toMatchObject({ slug: 'chen-lee', groupName: '' });
		expect(await org.operatorRecords.createMany([])).toEqual([]);
		expect(await org.count()).toBe(3);
		expect((await org.stored(created.id))?.organization_id).toBe(org.orgId);
	});

	it('refuses a slug that is taken, naming its constraint but not the clashing value, in the Organization only', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		await org.operatorRecords.create(newPerson('rivera-monica'));

		await expect(org.operatorRecords.create(newPerson('rivera-monica'))).rejects.toMatchObject({
			code: '23505',
			message: expect.stringContaining('personnel_org_slug_key'),
			details: null
		});
		await expect(
			org.operatorRecords.createMany([newPerson('chen-lee'), newPerson('rivera-monica')])
		).rejects.toMatchObject({ code: '23505' });
		expect(await org.count()).toBe(1);
		expect(await other.operatorRecords.create(newPerson('rivera-monica'))).toMatchObject({ slug: 'rivera-monica' });
	});

	it('refuses a name that is not a slug and a Group of another Organization, without conflict details', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const person = await org.seedOne({ group_id: org.alpha });

		const badSlug = await org.operatorRecords.create(newPerson('Not A Slug')).catch((error: unknown) => error);
		const foreignGroup = await org.operatorRecords
			.create({ ...newPerson('rivera-monica'), groupId: other.alpha })
			.catch((error: unknown) => error);
		const moved = await org.operatorRecords
			.updateEditable(person, { groupId: other.alpha })
			.catch((error: unknown) => error);

		expect(badSlug).toMatchObject({ message: expect.stringContaining('personnel_slug_check') });
		expect(foreignGroup).toMatchObject({ message: expect.stringContaining('foreign key') });
		expect(moved).toMatchObject({ message: expect.stringContaining('foreign key') });
		for (const error of [badSlug, foreignGroup, moved]) {
			expect(error).not.toHaveProperty('code');
			expect(error).not.toHaveProperty('details');
		}
		expect((await org.stored(person))?.group_id).toBe(org.alpha);
		expect(await org.count()).toBe(1);
	});

	it('refuses to create a Person for a viewer, and outside a Group-scoped member’s Groups', async () => {
		const org = await recordsOrganization();

		await expect(org.viewerRecords.create(newPerson('rivera-monica'))).rejects.toThrow('row-level security');
		await expect(org.scopedRecords.create(newPerson('rivera-monica'))).rejects.toThrow('row-level security');
		await expect(org.scopedRecords.create({ ...newPerson('rivera-monica'), groupId: org.bravo })).rejects.toThrow(
			'row-level security'
		);
		await expect(
			org.scopedRecords.createMany([
				{ ...newPerson('chen-lee'), groupId: org.alpha },
				{ ...newPerson('rivera-monica'), groupId: org.bravo }
			])
		).rejects.toThrow('row-level security');
		expect(await org.count()).toBe(0);
		expect(await org.scopedRecords.create({ ...newPerson('rivera-monica'), groupId: org.alpha })).toMatchObject({
			groupName: 'Alpha'
		});
	});
});

describe('Personnel record updates in Postgres', () => {
	it('changes only the fields it is given, clears a date with null, and joins the Group name', async () => {
		const org = await recordsOrganization();
		const id = await org.seedOne({ group_id: org.alpha, mos: '68W', deros: '2028-01-01' });

		const renamed = await org.operatorRecords.updateEditable(id, {
			rank: 'SSG',
			lastName: 'Jones',
			slug: 'jones-jamie'
		});
		const cleared = await org.operatorRecords.updateEditable(id, { ets: null, clinicRole: 'Lead' });
		const moved = await org.operatorRecords.updateEditable(id, { groupId: org.bravo });
		const unassigned = await org.operatorRecords.updateEditable(id, { groupId: null });

		expect(renamed).toEqual({
			id,
			slug: 'jones-jamie',
			rank: 'SSG',
			lastName: 'Jones',
			firstName: 'Jamie',
			clinicRole: 'Medic',
			mos: '68W',
			ets: '2027-01-01',
			deros: '2028-01-01',
			groupId: org.alpha,
			groupName: 'Alpha',
			archivedAt: null
		});
		expect(cleared).toMatchObject({ ets: null, clinicRole: 'Lead', rank: 'SSG', deros: '2028-01-01' });
		expect(moved).toMatchObject({ groupId: org.bravo, groupName: 'Bravo' });
		expect(unassigned).toMatchObject({ groupId: null, groupName: '' });
		expect(await org.operatorRecords.updateEditable(id, {})).toBeNull();
	});

	it('answers null for a missing, foreign, hidden or read-only Person and leaves the row alone', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const [inside, outside] = await org.seed([{ group_id: org.alpha }, { group_id: org.bravo }]);
		const foreign = await other.seedOne();
		const before = await org.stored(outside);

		expect(await org.operatorRecords.updateEditable(randomUUID(), { rank: 'SSG' })).toBeNull();
		expect(await org.operatorRecords.updateEditable(foreign, { rank: 'SSG' })).toBeNull();
		expect(await org.viewerRecords.updateEditable(inside, { rank: 'SSG' })).toBeNull();
		expect(await org.scopedRecords.updateEditable(outside, { rank: 'SSG' })).toBeNull();
		expect(await org.stored(outside)).toEqual(before);
		expect((await org.stored(inside))?.rank).toBe('SGT');
		expect((await other.stored(foreign))?.rank).toBe('SGT');
	});

	it('updates an archived Person unless it is told to touch only active People', async () => {
		const org = await recordsOrganization();
		const id = await org.seedOne({ archived_at: archivedAt });

		expect(await org.operatorRecords.updateEditable(id, { rank: 'SSG' }, { onlyActive: true })).toBeNull();
		expect((await org.stored(id))?.rank).toBe('SGT');
		expect(await org.operatorRecords.updateEditable(id, { rank: 'SSG' })).toMatchObject({ rank: 'SSG' });
	});

	it('refuses a slug that another Person holds, and a move out of a Group-scoped member’s Groups', async () => {
		const org = await recordsOrganization();
		const [first, second] = await org.seed([{ slug: 'first', group_id: org.alpha }, { slug: 'second' }]);

		await expect(org.operatorRecords.updateEditable(second, { slug: 'first' })).rejects.toMatchObject({
			code: '23505',
			message: expect.stringContaining('personnel_org_slug_key'),
			details: null
		});
		await expect(org.scopedRecords.updateEditable(first, { groupId: org.bravo })).rejects.toThrow('row-level security');
		await expect(org.scopedRecords.updateEditable(first, { groupId: null })).rejects.toThrow('row-level security');
		expect((await org.stored(first))?.group_id).toBe(org.alpha);
		expect((await org.stored(second))?.slug).toBe('second');
	});

	it('sets ETS and DEROS alone, and refuses a Person it cannot see', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const id = await org.seedOne({ group_id: org.alpha, deros: '2028-01-01' });
		const foreign = await other.seedOne();

		expect(await org.operatorRecords.updateDates(id, { ets: '2030-05-06' })).toMatchObject({
			id,
			slug: expect.any(String),
			ets: '2030-05-06',
			deros: '2028-01-01',
			groupId: org.alpha,
			groupName: ''
		});
		expect(await org.operatorRecords.updateDates(id, { deros: '2031-07-08' })).toMatchObject({
			ets: '2030-05-06',
			deros: '2031-07-08'
		});
		for (const missing of [randomUUID(), foreign]) {
			await expect(org.operatorRecords.updateDates(missing, { ets: '2030-05-06' })).rejects.toThrow();
		}
		await expect(org.viewerRecords.updateDates(id, { ets: '2040-01-01' })).rejects.toThrow();
		expect((await org.stored(id))?.ets).toBe('2030-05-06');
		expect((await other.stored(foreign))?.ets).toBe('2027-01-01');
	});
});

describe('Personnel moves and bulk edits in Postgres', () => {
	it('moves only active People of the Organization, each once, and answers who moved', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const [first, second, retired] = await org.seed([
			{ group_id: org.alpha },
			{ group_id: org.alpha },
			{ group_id: org.alpha, archived_at: archivedAt }
		]);
		const foreign = await other.seedOne({ group_id: other.alpha });

		expect(
			(await org.operatorRecords.moveToGroup([first, first, retired, foreign, randomUUID()], org.bravo)).sort()
		).toEqual([first]);
		expect(await org.operatorRecords.moveToGroup([], org.bravo)).toEqual([]);
		expect(await org.operatorRecords.moveToGroup([second], null)).toEqual([second]);

		expect((await org.stored(first))?.group_id).toBe(org.bravo);
		expect((await org.stored(second))?.group_id).toBeNull();
		expect((await org.stored(retired))?.group_id).toBe(org.alpha);
		expect((await other.stored(foreign))?.group_id).toBe(other.alpha);
	});

	it('moves only the People still in the Group they were expected to be in', async () => {
		const org = await recordsOrganization();
		const [inAlpha, inBravo, unassigned, retired] = await org.seed([
			{ group_id: org.alpha },
			{ group_id: org.bravo },
			{ group_id: null },
			{ group_id: org.alpha, archived_at: archivedAt }
		]);
		const everyone = [inAlpha, inBravo, unassigned, retired];

		expect(await org.operatorRecords.moveToGroup(everyone, org.bravo, { groupId: org.alpha })).toEqual([inAlpha]);
		expect(await org.operatorRecords.moveToGroup(everyone, org.alpha, { groupId: null })).toEqual([unassigned]);
		expect(await org.operatorRecords.moveToGroup(everyone, null, { groupId: org.bravo })).toHaveLength(2);

		expect(await Promise.all(everyone.map(async (id) => (await org.stored(id))?.group_id))).toEqual([
			null,
			null,
			org.alpha,
			org.alpha
		]);
	});

	it('moves nobody to a Group of another Organization, and nobody for a viewer or outside a scope', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const [inside, outside] = await org.seed([{ group_id: org.alpha }, { group_id: org.bravo }]);

		await expect(org.operatorRecords.moveToGroup([inside, outside], other.alpha)).rejects.toThrow('foreign key');
		expect(await org.viewerRecords.moveToGroup([inside, outside], null)).toEqual([]);
		expect(await org.scopedRecords.moveToGroup([inside, outside], org.alpha)).toEqual([inside]);
		await expect(org.scopedRecords.moveToGroup([inside], org.bravo)).rejects.toThrow('row-level security');

		expect((await org.stored(inside))?.group_id).toBe(org.alpha);
		expect((await org.stored(outside))?.group_id).toBe(org.bravo);
	});

	it('sets one field on only the active People of the Organization, each once', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const [first, second, retired] = await org.seed([{}, {}, { archived_at: archivedAt }]);
		const foreign = await other.seedOne();

		expect(
			await org.operatorRecords.setEditableField([first, first, retired, foreign], { field: 'mos', value: '68W' })
		).toEqual([first]);
		expect(await org.operatorRecords.setEditableField([], { field: 'rank', value: 'SSG' })).toEqual([]);
		expect(
			await org.operatorRecords.setEditableField([first, second], { field: 'ets', value: '2027-03-04' })
		).toHaveLength(2);
		expect(await org.operatorRecords.setEditableField([second], { field: 'clinicRole', value: 'Lead' })).toEqual([
			second
		]);
		expect(await org.operatorRecords.setEditableField([second], { field: 'rank', value: 'SSG' })).toEqual([second]);

		expect(await org.stored(first)).toMatchObject({ mos: '68W', ets: '2027-03-04', clinic_role: 'Medic', rank: 'SGT' });
		expect(await org.stored(second)).toMatchObject({ mos: '', ets: '2027-03-04', clinic_role: 'Lead', rank: 'SSG' });
		expect(await org.stored(retired)).toMatchObject({ mos: '', ets: '2027-01-01' });
		expect((await other.stored(foreign))?.ets).toBe('2027-01-01');
	});

	it('sets one field on only the People in a Group-scoped member’s Groups, leaving the rest unread and unchanged', async () => {
		const org = await recordsOrganization();
		const [inside, outside, unassigned] = await org.seed([
			{ group_id: org.alpha },
			{ group_id: org.bravo },
			{ group_id: null }
		]);

		expect(
			await org.scopedRecords.setEditableField([inside, outside, unassigned], { field: 'mos', value: '68Y' })
		).toEqual([inside]);

		expect((await org.stored(inside))?.mos).toBe('68Y');
		expect((await org.stored(outside))?.mos).toBe('');
		expect((await org.stored(unassigned))?.mos).toBe('');
	});

	it('changes nobody for a viewer, and refuses a date that is not one without changing anyone', async () => {
		const org = await recordsOrganization();
		const [first, second] = await org.seed([{}, {}]);

		expect(await org.viewerRecords.setEditableField([first, second], { field: 'mos', value: '68W' })).toEqual([]);
		await expect(
			org.operatorRecords.setEditableField([first, second], { field: 'ets', value: 'next spring' })
		).rejects.toThrow('date');
		expect(await org.stored(first)).toMatchObject({ mos: '', ets: '2027-01-01' });
		expect(await org.stored(second)).toMatchObject({ mos: '', ets: '2027-01-01' });
	});
});

describe('Personnel deletion in Postgres', () => {
	it('lets a configurer delete an archived Person, once, and never in another Organization', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const [retired, other2] = await org.seed([{ archived_at: archivedAt }, { archived_at: archivedAt }]);
		const foreign = await other.seedOne({ archived_at: archivedAt });

		await org.configurerRecords.delete(retired);
		await org.configurerRecords.delete(retired);
		await org.configurerRecords.delete(foreign);

		expect(await org.stored(retired)).toBeNull();
		expect(await org.stored(other2)).not.toBeNull();
		expect(await other.stored(foreign)).not.toBeNull();
	});

	it('leaves an active Person in place, and an archived one for an operator or viewer, without an error', async () => {
		const org = await recordsOrganization();
		const [active, retired] = await org.seed([{}, { archived_at: archivedAt }]);

		await org.configurerRecords.delete(active);
		await org.operatorRecords.delete(retired);
		await org.viewerRecords.delete(retired);

		expect(await org.stored(active)).not.toBeNull();
		expect(await org.stored(retired)).not.toBeNull();
	});

	it('answers 409 for a Person who was just picked for a tasking, and keeps them', async () => {
		const org = await recordsOrganization();
		const retired = await org.seedOne({ archived_at: archivedAt });
		const { id: taskingId } = await must(
			db.service
				.from('calendar_taskings')
				.insert({ organization_id: org.orgId, title: 'Range detail', suspense_on: '2026-12-31' })
				.select('id')
				.single()
		);
		await must(
			db.service
				.from('calendar_tasking_participants')
				.insert({ organization_id: org.orgId, tasking_id: taskingId, personnel_id: retired })
		);

		await expect(org.configurerRecords.delete(retired)).rejects.toMatchObject({
			status: 409,
			message: 'This person was just picked for a tasking. Remove them from it before deleting.'
		});
		expect(await org.stored(retired)).not.toBeNull();
	});
});

describe('Personnel records of a member who belongs to two Organizations', () => {
	it('binds every read and write to the Organization the adapter was made for', async () => {
		const org = await recordsOrganization();
		const other = await recordsOrganization();
		const both = await db.signInMember([org.orgId, other.orgId], { lane: 'personnel', level: 'configure' });
		const records = createSupabasePersonnelRecordPersistence(both, org.orgId);
		const [active, retired] = await other.seed([{ slug: 'other-active' }, { archived_at: archivedAt }]);

		expect(await records.findById(active)).toBeNull();
		expect(await records.findBySlug('other-active')).toBeNull();
		expect(await records.findWriteReference(active)).toBeNull();
		expect(await records.findGroupReference(active)).toBeNull();
		expect(await records.listArchiveCandidates([active, retired])).toEqual([]);
		expect((await records.findDisplayNamesByIds([active])).size).toBe(0);
		expect((await records.listImportSlugs()).map((row) => row.slug)).not.toContain('other-active');

		expect(await records.updateEditable(active, { rank: 'SSG' })).toBeNull();
		await expect(records.updateDates(active, { ets: '2030-01-01' })).rejects.toThrow();
		expect(await records.moveToGroup([active], org.alpha)).toEqual([]);
		expect(await records.setEditableField([active], { field: 'rank', value: 'SSG' })).toEqual([]);
		await records.delete(retired);

		expect(await other.stored(active)).toMatchObject({ rank: 'SGT', ets: '2027-01-01', group_id: null });
		expect(await other.stored(retired)).not.toBeNull();
	});
});
