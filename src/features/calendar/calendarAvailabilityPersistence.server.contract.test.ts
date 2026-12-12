import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseCalendarAvailabilityPersistence } from './calendarAvailabilityPersistence.server';
import type { AvailabilityImportWrite } from './contracts';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const uniqueName = () => `Status ${randomUUID()}`;

async function calendarOrganization() {
	const orgId = await db.createOrganization();
	const members = new Map<string, ReturnType<DisposableSupabase['signInMember']>>();

	function memberAt(level: CapabilityLevel, groupIds?: string[]) {
		const key = `${level}:${groupIds?.join(',') ?? ''}`;
		if (!members.has(key)) members.set(key, db.signInMember(orgId, { lane: 'calendar', level, groupIds }));
		return members.get(key)!;
	}

	async function addGroup() {
		const { id } = await must(
			db.service
				.from('groups')
				.insert({ organization_id: orgId, name: `Group ${randomUUID()}` })
				.select('id')
				.single()
		);
		return id;
	}

	async function addPerson(groupId: string | null = null) {
		const { id } = await must(
			db.service
				.from('personnel')
				.insert({
					organization_id: orgId,
					rank: 'SGT',
					first_name: 'Contract',
					last_name: 'Person',
					slug: `contract-${randomUUID()}`,
					group_id: groupId
				})
				.select('id')
				.single()
		);
		return id;
	}

	async function addStatusType() {
		const { id } = await must(
			db.service.from('status_types').insert({ organization_id: orgId, name: uniqueName() }).select('id').single()
		);
		return id;
	}

	async function seedEntry(
		personnelId: string,
		statusTypeId: string,
		startDate: string,
		endDate = startDate,
		note: string | null = null
	) {
		const { id } = await must(
			db.service
				.from('availability_entries')
				.insert({
					organization_id: orgId,
					personnel_id: personnelId,
					status_type_id: statusTypeId,
					start_date: startDate,
					end_date: endDate,
					note
				})
				.select('id')
				.single()
		);
		return id;
	}

	return {
		orgId,
		addGroup,
		addPerson,
		addStatusType,
		seedEntry,
		async availability(level: CapabilityLevel, groupIds?: string[]) {
			const scopeIds = groupIds ?? [];
			return createSupabaseCalendarAvailabilityPersistence(await memberAt(level, groupIds), {
				orgId,
				scopeSet: groupCoverageForTest(groupIds ? { kind: 'groups', groupIds } : { kind: 'organization' }),
				loadScopedPersonnelIds: async () =>
					(
						await must(
							db.service
								.from('personnel')
								.select('id')
								.eq('organization_id', orgId)
								.in('group_id', scopeIds.length ? scopeIds : [randomUUID()])
						)
					).map((row) => row.id)
			});
		},
		async stored(id: string) {
			return must(db.service.from('availability_entries').select('*').eq('id', id).maybeSingle());
		},
		async storedFor(personnelId: string) {
			return must(
				db.service
					.from('availability_entries')
					.select('id, status_type_id, start_date, end_date, note')
					.eq('personnel_id', personnelId)
					.order('start_date')
			);
		}
	};
}

const ids = (entries: Array<{ id: string }>) => entries.map((entry) => entry.id).sort();

describe('Availability entries in Postgres', () => {
	it('creates an entry with a null note by default and patches only the submitted fields', async () => {
		const org = await calendarOrganization();
		const [person, leave, duty] = [await org.addPerson(), await org.addStatusType(), await org.addStatusType()];
		const availability = await org.availability('operate');

		const created = await availability.create({
			personnelId: person,
			statusTypeId: leave,
			startDate: '2030-01-10',
			endDate: '2030-01-12'
		});
		expect(created).toMatchObject({
			personnelId: person,
			statusTypeId: leave,
			startDate: '2030-01-10',
			endDate: '2030-01-12',
			note: null,
			organization_id: org.orgId
		});

		await availability.update(created.id, { note: 'Block leave' });
		const moved = await availability.update(created.id, { statusTypeId: duty, endDate: '2030-01-15' });
		expect(moved).toMatchObject({
			id: created.id,
			statusTypeId: duty,
			startDate: '2030-01-10',
			endDate: '2030-01-15',
			note: 'Block leave'
		});
		expect(await availability.update(created.id, { note: null })).toMatchObject({ note: null });
	});

	it('refuses an end date before the start, a long note and a status type from another Organization', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const [person, leave] = [await org.addPerson(), await org.addStatusType()];
		const foreign = await other.addStatusType();
		const availability = await org.availability('operate');
		const entry = { personnelId: person, statusTypeId: leave, startDate: '2030-02-10', endDate: '2030-02-10' };

		await expect(availability.create({ ...entry, endDate: '2030-02-09' })).rejects.toMatchObject({
			status: 400,
			message: 'End date must be on or after the start date'
		});
		await expect(availability.create({ ...entry, note: 'x'.repeat(201) })).rejects.toMatchObject({
			status: 400,
			message: 'Note must be 200 characters or fewer'
		});
		await expect(availability.create({ ...entry, statusTypeId: foreign })).rejects.toMatchObject({
			status: 404,
			message: 'Status type is unavailable for this Unit'
		});
		expect(await availability.create({ ...entry, note: 'x'.repeat(200) })).toMatchObject({ statusTypeId: leave });
		expect(await org.storedFor(person)).toHaveLength(1);
	});

	it('refuses a member who can only view, and a Person outside the member Group scope', async () => {
		const org = await calendarOrganization();
		const [inside, outside] = [await org.addGroup(), await org.addGroup()];
		const [insider, outsider] = [await org.addPerson(inside), await org.addPerson(outside)];
		const leave = await org.addStatusType();
		const entry = { statusTypeId: leave, startDate: '2030-03-01', endDate: '2030-03-01' };

		await expect((await org.availability('view')).create({ ...entry, personnelId: insider })).rejects.toMatchObject({
			status: 403
		});
		const scoped = await org.availability('operate', [inside]);
		await expect(scoped.create({ ...entry, personnelId: outsider })).rejects.toMatchObject({ status: 403 });
		expect(await scoped.create({ ...entry, personnelId: insider })).toMatchObject({ personnelId: insider });
		expect(await org.storedFor(outsider)).toEqual([]);
	});

	it('does not update an entry of another Organization or outside the member Group scope', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const [inside, outside] = [await org.addGroup(), await org.addGroup()];
		const outsider = await org.addPerson(outside);
		const foreignPerson = await other.addPerson();
		const [leave, foreignLeave] = [await org.addStatusType(), await other.addStatusType()];
		const outsiderEntry = await org.seedEntry(outsider, leave, '2030-03-05');
		const foreignEntry = await other.seedEntry(foreignPerson, foreignLeave, '2030-03-05');
		const scoped = await org.availability('operate', [inside]);

		await expect(scoped.update(outsiderEntry, { note: 'changed' })).rejects.toThrow();
		await expect(scoped.update(foreignEntry, { note: 'changed' })).rejects.toThrow();
		expect(await org.stored(outsiderEntry)).toMatchObject({ note: null });
		expect(await other.stored(foreignEntry)).toMatchObject({ note: null });
	});

	it('creates many entries in one transaction and none when one is refused', async () => {
		const org = await calendarOrganization();
		const [one, two, leave] = [await org.addPerson(), await org.addPerson(), await org.addStatusType()];
		const availability = await org.availability('operate');
		const entry = (personnelId: string, endDate = '2030-04-02') => ({
			personnelId,
			statusTypeId: leave,
			startDate: '2030-04-01',
			endDate
		});

		expect(await availability.createMany([])).toEqual([]);
		const saved = await availability.createMany([entry(one), entry(two)]);
		expect(saved.map((row) => row.personnelId).sort()).toEqual([one, two].sort());

		await expect(availability.createMany([entry(one, '2030-04-03'), entry(two, '2030-03-01')])).rejects.toMatchObject({
			status: 400
		});
		expect(await org.storedFor(one)).toHaveLength(1);
		expect(await org.storedFor(two)).toHaveLength(1);
	});
});

describe('Availability reads in Postgres', () => {
	it('lists entries overlapping the range inclusively, optionally for one Person or a set of People', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const [one, two, three] = [await org.addPerson(), await org.addPerson(), await org.addPerson()];
		const [leave, foreignLeave] = [await org.addStatusType(), await other.addStatusType()];
		await org.seedEntry(one, leave, '2030-05-01', '2030-05-09');
		const touchesStart = await org.seedEntry(one, leave, '2030-05-05', '2030-05-10');
		const inside = await org.seedEntry(two, leave, '2030-05-12');
		const touchesEnd = await org.seedEntry(three, leave, '2030-05-20', '2030-05-25');
		await org.seedEntry(one, leave, '2030-05-21', '2030-05-22');
		await other.seedEntry(await other.addPerson(), foreignLeave, '2030-05-12');
		const availability = await org.availability('operate');
		const range = { rangeStart: '2030-05-10', rangeEnd: '2030-05-20' };

		expect(ids(await availability.listOverlapping(range))).toEqual(
			ids([{ id: touchesStart }, { id: inside }, { id: touchesEnd }])
		);
		expect(ids(await availability.listOverlapping({ ...range, personnelId: one }))).toEqual([touchesStart]);
		expect(ids(await availability.listOverlapping({ ...range, personnelIds: [one, two] }))).toEqual(
			ids([{ id: touchesStart }, { id: inside }])
		);
		expect(await availability.listOverlapping({ ...range, personnelIds: [] })).toEqual([]);
	});

	it('orders by end date when asked, with the entry id breaking ties', async () => {
		const org = await calendarOrganization();
		const [person, leave] = [await org.addPerson(), await org.addStatusType()];
		const late = await org.seedEntry(person, leave, '2030-06-01', '2030-06-20');
		const tiedOne = await org.seedEntry(person, leave, '2030-06-02', '2030-06-10');
		const tiedTwo = await org.seedEntry(person, leave, '2030-06-03', '2030-06-10');
		const early = await org.seedEntry(person, leave, '2030-06-04', '2030-06-05');
		const availability = await org.availability('operate');

		const listed = await availability.listOverlapping({
			rangeStart: '2030-06-01',
			rangeEnd: '2030-06-30',
			orderByEndDate: true
		});
		expect(listed.map((row) => row.id)).toEqual([early, ...[tiedOne, tiedTwo].sort(), late]);
	});

	it('reads only Persons in the member Group scope', async () => {
		const org = await calendarOrganization();
		const [inside, outside] = [await org.addGroup(), await org.addGroup()];
		const [insider, outsider] = [await org.addPerson(inside), await org.addPerson(outside)];
		const leave = await org.addStatusType();
		const insiderEntry = await org.seedEntry(insider, leave, '2030-07-01');
		await org.seedEntry(outsider, leave, '2030-07-01');
		const range = { rangeStart: '2030-07-01', rangeEnd: '2030-07-01' };
		const scoped = await org.availability('operate', [inside]);

		expect(ids(await scoped.listOverlapping(range))).toEqual([insiderEntry]);
		expect(await scoped.listOverlapping({ ...range, personnelId: outsider })).toEqual([]);
		expect(await scoped.listOverlapping({ ...range, personnelIds: [outsider] })).toEqual([]);
		expect(await scoped.listPersonnelHistory(outsider)).toEqual([]);
		expect(await scoped.findReference(insiderEntry)).toEqual({ personnelId: insider });
	});

	it('lists a Person history newest first and finds an entry reference only in its own Organization', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const [person, leave] = [await org.addPerson(), await org.addStatusType()];
		const oldest = await org.seedEntry(person, leave, '2029-01-01');
		const newest = await org.seedEntry(person, leave, '2031-01-01');
		const middle = await org.seedEntry(person, leave, '2030-01-01');
		const foreign = await other.seedEntry(await other.addPerson(), await other.addStatusType(), '2030-01-01');
		const availability = await org.availability('view');

		expect((await availability.listPersonnelHistory(person)).map((row) => row.id)).toEqual([newest, middle, oldest]);
		expect(await availability.findReference(middle)).toEqual({ personnelId: person });
		expect(await availability.findReference(foreign)).toBeNull();
		expect(await availability.findReference(randomUUID())).toBeNull();
	});
});

describe('Availability removal and undo in Postgres', () => {
	it('deletes unchanged entries and keeps one that was edited since it was read', async () => {
		const org = await calendarOrganization();
		const [person, leave, duty] = [await org.addPerson(), await org.addStatusType(), await org.addStatusType()];
		const unchanged = await org.seedEntry(person, leave, '2030-08-01', '2030-08-02', 'Keep note');
		const edited = await org.seedEntry(person, leave, '2030-08-10');
		const availability = await org.availability('operate');
		const read = (id: string, over = {}) => ({
			id,
			personnelId: person,
			statusTypeId: leave,
			startDate: '2030-08-01',
			endDate: '2030-08-02',
			note: 'Keep note',
			...over
		});

		expect(await availability.deleteUnchanged([])).toEqual([]);
		const deleted = await availability.deleteUnchanged([
			read(unchanged),
			read(edited, { startDate: '2030-08-10', endDate: '2030-08-10', statusTypeId: duty, note: null })
		]);
		expect(deleted).toEqual([unchanged]);
		expect(await org.stored(unchanged)).toBeNull();
		expect(await org.stored(edited)).not.toBeNull();
	});

	it('keeps an entry whose note, dates or Person differ from what was read, each on its own', async () => {
		const org = await calendarOrganization();
		const [person, other] = [await org.addPerson(), await org.addPerson()];
		const leave = await org.addStatusType();
		const availability = await org.availability('operate');
		const read = (id: string, over = {}) => ({
			id,
			personnelId: person,
			statusTypeId: leave,
			startDate: '2030-09-01',
			endDate: '2030-09-02',
			note: 'Read note',
			...over
		});
		const changed = {
			note: { note: 'Edited note' },
			clearedNote: { note: null },
			start: { startDate: '2030-09-02' },
			end: { endDate: '2030-09-03' },
			person: { personnelId: other }
		};
		const ids = new Map<string, string>();
		for (const key of Object.keys(changed))
			ids.set(key, await org.seedEntry(person, leave, '2030-09-01', '2030-09-02', 'Read note'));

		const deleted = await availability.deleteUnchanged(
			[...ids].map(([key, id]) => read(id, changed[key as keyof typeof changed]))
		);

		expect(deleted).toEqual([]);
		for (const id of ids.values()) expect(await org.stored(id)).not.toBeNull();
	});

	it('removes entries in its Organization and Group scope and reports the count removed', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const [inside, outside] = [await org.addGroup(), await org.addGroup()];
		const [insider, outsider] = [await org.addPerson(inside), await org.addPerson(outside)];
		const leave = await org.addStatusType();
		const mine = await org.seedEntry(insider, leave, '2030-09-01');
		const outOfScope = await org.seedEntry(outsider, leave, '2030-09-01');
		const foreign = await other.seedEntry(await other.addPerson(), await other.addStatusType(), '2030-09-01');
		const scoped = await org.availability('operate', [inside]);

		expect(await scoped.deleteIds([mine, outOfScope, foreign, randomUUID()])).toBe(1);
		expect(await org.stored(mine)).toBeNull();
		expect(await org.stored(outOfScope)).not.toBeNull();
		expect(await other.stored(foreign)).not.toBeNull();
		expect(await scoped.findPersonnelIds([outOfScope])).toEqual([]);
		expect(await (await org.availability('view')).findPersonnelIds([outOfScope, outOfScope])).toEqual([outsider]);
	});

	it('refuses a removal without operate access or with none or too many ids', async () => {
		const org = await calendarOrganization();
		const [person, leave] = [await org.addPerson(), await org.addStatusType()];
		const entry = await org.seedEntry(person, leave, '2030-09-10');

		await expect((await org.availability('view')).deleteIds([entry])).rejects.toMatchObject({ status: 403 });
		const availability = await org.availability('operate');
		await expect(availability.deleteIds([])).rejects.toMatchObject({ status: 400 });
		await expect(availability.deleteIds(Array.from({ length: 501 }, () => randomUUID()))).rejects.toMatchObject({
			status: 400
		});
		expect(await org.stored(entry)).not.toBeNull();
	});

	it('restores a removed entry with its identity once, for the member who removed it', async () => {
		const org = await calendarOrganization();
		const [person, leave] = [await org.addPerson(), await org.addStatusType()];
		const entry = await org.seedEntry(person, leave, '2030-10-01', '2030-10-03', 'Restore me');
		const availability = await org.availability('operate');
		const claim = [{ id: entry, personnelId: person }];

		await availability.deleteIds([entry]);
		const restored = await availability.restoreRemoved(claim);
		expect(restored).toMatchObject([
			{ id: entry, personnelId: person, statusTypeId: leave, startDate: '2030-10-01', note: 'Restore me' }
		]);
		expect(await availability.restoreRemoved(claim)).toEqual([]);
		expect(await org.storedFor(person)).toHaveLength(1);
	});

	it('restores nothing for another member, a wrong Person claim or a status that overlaps again', async () => {
		const org = await calendarOrganization();
		const [person, other, leave] = [await org.addPerson(), await org.addPerson(), await org.addStatusType()];
		const entry = await org.seedEntry(person, leave, '2030-11-01', '2030-11-05');
		const wrongClaim = await org.seedEntry(person, leave, '2030-12-01');
		const blocked = await org.seedEntry(person, leave, '2031-01-01', '2031-01-05');
		const mine = await org.availability('operate');
		const colleague = createSupabaseCalendarAvailabilityPersistence(
			await db.signInMember(org.orgId, { lane: 'calendar', level: 'operate' }),
			{
				orgId: org.orgId,
				scopeSet: groupCoverageForTest({ kind: 'organization' }),
				loadScopedPersonnelIds: async () => []
			}
		);

		await mine.deleteIds([entry, wrongClaim, blocked]);
		await org.seedEntry(person, leave, '2031-01-03', '2031-01-04');
		expect(await colleague.restoreRemoved([{ id: entry, personnelId: person }])).toEqual([]);
		expect(await mine.restoreRemoved([{ id: wrongClaim, personnelId: other }])).toEqual([]);
		expect(await mine.restoreRemoved([{ id: blocked, personnelId: person }])).toEqual([]);
		expect(await org.stored(entry)).toBeNull();
		expect(await org.stored(wrongClaim)).toBeNull();
		expect(await org.stored(blocked)).toBeNull();
		// Another member's attempt does not use up the Undo of the member who removed the entry.
		expect(await mine.restoreRemoved([{ id: entry, personnelId: person }])).toMatchObject([{ id: entry }]);
	});

	it('refuses a restore without operate access or with more claims than ids', async () => {
		const org = await calendarOrganization();
		const person = await org.addPerson();
		const claim = [{ id: randomUUID(), personnelId: person }];

		await expect((await org.availability('view')).restoreRemoved(claim)).rejects.toMatchObject({ status: 403 });
		await expect(
			(await org.availability('operate')).restoreRemoved(
				Array.from({ length: 501 }, () => ({ id: randomUUID(), personnelId: person }))
			)
		).rejects.toMatchObject({ status: 400 });
	});
});

describe('Availability import in Postgres', () => {
	function importEntry(
		personnelId: string,
		statusTypeId: string,
		over: Partial<AvailabilityImportWrite> = {}
	): AvailabilityImportWrite {
		return {
			personnelId,
			statusTypeId,
			startDate: '2031-03-10',
			endDate: '2031-03-12',
			note: null,
			overlap: 'none',
			alongside: [],
			replaces: [],
			...over
		};
	}

	it('inserts entries that overlap nothing and reports none stale', async () => {
		const org = await calendarOrganization();
		const [person, leave] = [await org.addPerson(), await org.addStatusType()];
		const availability = await org.availability('operate');

		expect(
			await availability.insertReplacing([
				importEntry(person, leave, { note: 'First' }),
				importEntry(person, leave, { startDate: '2031-03-20', endDate: '2031-03-21' })
			])
		).toEqual({ inserted: 2, deleted: 0, stale: [] });
		expect(await org.storedFor(person)).toMatchObject([{ note: 'First' }, { start_date: '2031-03-20' }]);
	});

	it('marks an entry stale when it repeats a saved status or overlaps one nobody reviewed, and still inserts the rest', async () => {
		const org = await calendarOrganization();
		const [person, leave, duty] = [await org.addPerson(), await org.addStatusType(), await org.addStatusType()];
		await org.seedEntry(person, leave, '2031-04-10', '2031-04-12');
		await org.seedEntry(person, duty, '2031-05-10', '2031-05-12');
		const availability = await org.availability('operate');

		const result = await availability.insertReplacing([
			importEntry(person, leave, { startDate: '2031-04-10', endDate: '2031-04-12', overlap: 'keep' }),
			importEntry(person, leave, { startDate: '2031-05-11', endDate: '2031-05-11' }),
			importEntry(person, leave, { startDate: '2031-06-01', endDate: '2031-06-01' })
		]);
		expect(result).toEqual({ inserted: 1, deleted: 0, stale: [0, 1] });
		expect(await org.storedFor(person)).toHaveLength(3);
	});

	it('keeps an overlapping entry of another status when the import allows overlap', async () => {
		const org = await calendarOrganization();
		const [person, leave, duty] = [await org.addPerson(), await org.addStatusType(), await org.addStatusType()];
		await org.seedEntry(person, leave, '2031-07-10', '2031-07-12');
		const availability = await org.availability('operate');

		expect(
			await availability.insertReplacing([
				importEntry(person, duty, { startDate: '2031-07-11', endDate: '2031-07-11', overlap: 'keep' })
			])
		).toEqual({ inserted: 1, deleted: 0, stale: [] });
		expect(await org.storedFor(person)).toHaveLength(2);
	});

	it('accepts an overlap another entry of the same import accompanies', async () => {
		const org = await calendarOrganization();
		const [person, leave, duty] = [await org.addPerson(), await org.addStatusType(), await org.addStatusType()];
		await org.seedEntry(person, leave, '2031-08-10', '2031-08-12');
		const availability = await org.availability('operate');

		expect(
			await availability.insertReplacing([
				importEntry(person, duty, {
					startDate: '2031-08-11',
					endDate: '2031-08-11',
					overlap: 'none',
					alongside: [{ statusTypeId: leave, startDate: '2031-08-10', endDate: '2031-08-12' }]
				})
			])
		).toEqual({ inserted: 1, deleted: 0, stale: [] });
	});

	it('replaces the reviewed entries it overlaps and counts them deleted', async () => {
		const org = await calendarOrganization();
		const [person, leave, duty] = [await org.addPerson(), await org.addStatusType(), await org.addStatusType()];
		const saved = await org.seedEntry(person, leave, '2031-09-10', '2031-09-12', 'Old');
		const availability = await org.availability('operate');

		const result = await availability.insertReplacing([
			importEntry(person, duty, {
				startDate: '2031-09-11',
				endDate: '2031-09-13',
				overlap: 'replace',
				replaces: [{ id: saved, statusTypeId: leave, startDate: '2031-09-10', endDate: '2031-09-12', note: 'Old' }]
			})
		]);
		expect(result).toEqual({ inserted: 1, deleted: 1, stale: [] });
		expect(await org.stored(saved)).toBeNull();
		expect(await org.storedFor(person)).toMatchObject([{ status_type_id: duty, start_date: '2031-09-11' }]);
	});

	it('marks a replace stale when a reviewed entry changed or no longer overlaps, and deletes nothing for it', async () => {
		const org = await calendarOrganization();
		const [person, leave, duty] = [await org.addPerson(), await org.addStatusType(), await org.addStatusType()];
		const changed = await org.seedEntry(person, leave, '2031-10-10', '2031-10-12', 'Edited since review');
		const apart = await org.seedEntry(person, leave, '2031-11-10', '2031-11-12');
		const availability = await org.availability('operate');
		const review = (id: string, from: string, through: string, note: string | null = null) => ({
			id,
			statusTypeId: leave,
			startDate: from,
			endDate: through,
			note
		});

		const result = await availability.insertReplacing([
			importEntry(person, duty, {
				startDate: '2031-10-11',
				endDate: '2031-10-11',
				overlap: 'replace',
				replaces: [review(changed, '2031-10-10', '2031-10-12', 'Reviewed note')]
			}),
			importEntry(person, duty, {
				startDate: '2031-12-01',
				endDate: '2031-12-02',
				overlap: 'replace',
				replaces: [review(apart, '2031-11-10', '2031-11-12')]
			})
		]);
		expect(result).toEqual({ inserted: 0, deleted: 0, stale: [0, 1] });
		expect(await org.stored(changed)).not.toBeNull();
		expect(await org.stored(apart)).not.toBeNull();
	});

	it('refuses an import without operate access or with no entries, and keeps the Person scope', async () => {
		const org = await calendarOrganization();
		const [person, leave] = [await org.addPerson(), await org.addStatusType()];

		await expect((await org.availability('view')).insertReplacing([importEntry(person, leave)])).rejects.toMatchObject({
			status: 403
		});
		await expect((await org.availability('operate')).insertReplacing([])).rejects.toMatchObject({ status: 400 });
		expect(await org.storedFor(person)).toEqual([]);
	});

	it('inserts nothing when one entry is refused', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const [person, leave, foreignLeave] = [
			await org.addPerson(),
			await org.addStatusType(),
			await other.addStatusType()
		];
		const availability = await org.availability('operate');

		await expect(
			availability.insertReplacing([
				importEntry(person, leave),
				importEntry(person, foreignLeave, { startDate: '2031-12-20', endDate: '2031-12-20' })
			])
		).rejects.toMatchObject({ status: 404 });
		expect(await org.storedFor(person)).toEqual([]);
	});
});
