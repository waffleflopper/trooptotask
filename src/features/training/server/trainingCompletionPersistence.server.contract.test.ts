import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { TablesInsert } from '$lib/server/database.types';
import { createSupabaseTrainingCompletionPersistence } from './trainingCompletionPersistence.server';

type RecordFields = Partial<
	Pick<TablesInsert<'personnel_trainings'>, 'completion_date' | 'expiration_date' | 'notes' | 'certificate_url'>
>;

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function completionOrganization() {
	const orgId = await db.createOrganization();
	const members = new Map<CapabilityLevel, ReturnType<DisposableSupabase['signInMember']>>();

	function memberAt(level: CapabilityLevel) {
		if (!members.has(level)) members.set(level, db.signInMember(orgId, { lane: 'training', level }));
		return members.get(level)!;
	}

	async function addPerson(lastName: string) {
		const { id } = await must(
			db.service
				.from('personnel')
				.insert({
					organization_id: orgId,
					rank: 'SGT',
					first_name: 'Contract',
					last_name: lastName,
					slug: `contract-${randomUUID()}`
				})
				.select('id')
				.single()
		);
		return id;
	}

	async function addTypes(count: number, extra: { archived?: boolean } = {}) {
		const saved = await must(
			db.service
				.from('training_types')
				.insert(
					Array.from({ length: count }, (_, index) => ({
						organization_id: orgId,
						name: `Type ${index} ${randomUUID()}`
					}))
				)
				.select('id')
		);
		const ids = saved.map(({ id }) => id);
		if (extra.archived) {
			await must(db.service.from('training_types').update({ archived_at: new Date().toISOString() }).in('id', ids));
		}
		return ids;
	}

	async function seedRecords(pairs: [personnelId: string, trainingTypeId: string][], fields: RecordFields = {}) {
		const saved = await must(
			db.service
				.from('personnel_trainings')
				.insert(
					pairs.map(([personnel_id, training_type_id]) => ({
						organization_id: orgId,
						personnel_id,
						training_type_id,
						...fields
					}))
				)
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	return {
		orgId,
		addPerson,
		addTypes,
		async completions(level: CapabilityLevel) {
			return createSupabaseTrainingCompletionPersistence(await memberAt(level), orgId);
		},
		async addPeople(count: number) {
			const saved = await must(
				db.service
					.from('personnel')
					.insert(
						Array.from({ length: count }, (_, index) => ({
							organization_id: orgId,
							rank: 'SGT',
							first_name: 'Contract',
							last_name: `Person ${index}`,
							slug: `contract-${randomUUID()}`
						}))
					)
					.select('id')
			);
			return saved.map(({ id }) => id);
		},
		seedRecords,
		async seedRecord(personnelId: string, trainingTypeId: string, fields: RecordFields = {}) {
			const [id] = await seedRecords([[personnelId, trainingTypeId]], fields);
			return id;
		},
		async seedManyHistory(personnelId: string, trainingTypeIds: string[]) {
			const saved = await must(
				db.service
					.from('personnel_training_history')
					.insert(
						trainingTypeIds.map((training_type_id) => ({
							organization_id: orgId,
							personnel_id: personnelId,
							training_type_id
						}))
					)
					.select('id')
			);
			return saved.map(({ id }) => id);
		},
		async seedHistory(personnelId: string, trainingTypeId: string, fields: RecordFields = {}) {
			const { id } = await must(
				db.service
					.from('personnel_training_history')
					.insert({
						organization_id: orgId,
						personnel_id: personnelId,
						training_type_id: trainingTypeId,
						completion_date: fields.completion_date,
						expiration_date: fields.expiration_date,
						notes: fields.notes
					})
					.select('id')
					.single()
			);
			return id;
		},
		async stored(id: string) {
			return must(db.service.from('personnel_trainings').select('*').eq('id', id).maybeSingle());
		},
		async storedHistory(personnelId: string, trainingTypeId: string) {
			return must(
				db.service
					.from('personnel_training_history')
					.select('completion_date, expiration_date, notes')
					.eq('personnel_id', personnelId)
					.eq('training_type_id', trainingTypeId)
					.order('completion_date', { ascending: true, nullsFirst: true })
			);
		},
		async storedCount() {
			const { count } = await db.service
				.from('personnel_trainings')
				.select('id', { count: 'exact', head: true })
				.eq('organization_id', orgId);
			return count;
		}
	};
}

const savedFields = [
	'id',
	'personnelId',
	'trainingTypeId',
	'completionDate',
	'expirationDate',
	'notes',
	'certificateUrl',
	'organization_id',
	'created_at',
	'updated_at'
].sort();

describe('Training records in Postgres', () => {
	it('creates a blank record, then one with every field, for the Organization the adapter was opened for', async () => {
		const org = await completionOrganization();
		const completions = await org.completions('operate');
		const personId = await org.addPerson('Person');
		const [blankType, fullType] = await org.addTypes(2);

		const blank = await completions.createRecord({ personnelId: personId, trainingTypeId: blankType });
		const full = await completions.createRecord({
			personnelId: personId,
			trainingTypeId: fullType,
			completionDate: '2026-01-15',
			expirationDate: '2027-01-15',
			notes: 'Range day'
		});

		expect(Object.keys(blank ?? {}).sort()).toEqual(savedFields);
		expect(blank).toMatchObject({
			personnelId: personId,
			trainingTypeId: blankType,
			completionDate: null,
			expirationDate: null,
			notes: null,
			certificateUrl: null,
			organization_id: org.orgId
		});
		expect(full).toMatchObject({
			trainingTypeId: fullType,
			completionDate: '2026-01-15',
			expirationDate: '2027-01-15',
			notes: 'Range day'
		});
		expect(await org.stored(full!.id)).toMatchObject({ organization_id: org.orgId, completion_date: '2026-01-15' });
	});

	it('answers null for a second record of one Person and type, and lets another Organization have its own', async () => {
		const org = await completionOrganization();
		const other = await completionOrganization();
		const completions = await org.completions('operate');
		const personId = await org.addPerson('Person');
		const [typeId] = await org.addTypes(1);
		const first = await completions.createRecord({ personnelId: personId, trainingTypeId: typeId, notes: 'First' });

		expect(
			await completions.createRecord({ personnelId: personId, trainingTypeId: typeId, notes: 'Second' })
		).toBeNull();

		expect(await org.stored(first!.id)).toMatchObject({ notes: 'First' });
		expect(await org.storedCount()).toBe(1);
		const otherPerson = await other.addPerson('Person');
		const [otherType] = await other.addTypes(1);
		expect(
			await (await other.completions('operate')).createRecord({ personnelId: otherPerson, trainingTypeId: otherType })
		).not.toBeNull();
	});

	it('refuses a record for a Person or type of another Organization, and one from a viewer', async () => {
		const org = await completionOrganization();
		const other = await completionOrganization();
		const personId = await org.addPerson('Person');
		const [typeId] = await org.addTypes(1);
		const foreignPerson = await other.addPerson('Foreign');
		const [foreignType] = await other.addTypes(1);
		const operator = await org.completions('operate');

		await expect(operator.createRecord({ personnelId: foreignPerson, trainingTypeId: typeId })).rejects.toThrow();
		await expect(operator.createRecord({ personnelId: personId, trainingTypeId: foreignType })).rejects.toThrow();
		await expect(
			(await org.completions('view')).createRecord({ personnelId: personId, trainingTypeId: typeId })
		).rejects.toThrow('row-level security');
		expect(await org.storedCount()).toBe(0);
		expect(await other.storedCount()).toBe(0);
	});

	it('finds a record, its pair and its completion date, and nothing for a missing or foreign one', async () => {
		const org = await completionOrganization();
		const other = await completionOrganization();
		const completions = await org.completions('view');
		const personId = await org.addPerson('Person');
		const [typeId, otherType] = await org.addTypes(2);
		const id = await org.seedRecord(personId, typeId, { completion_date: '2026-02-01', expiration_date: '2027-02-01' });
		const foreignPerson = await other.addPerson('Foreign');
		const [foreignType] = await other.addTypes(1);
		const foreignId = await other.seedRecord(foreignPerson, foreignType);

		expect(await completions.findResource(id)).toEqual({
			personnelId: personId,
			trainingTypeId: typeId,
			completionDate: '2026-02-01'
		});
		expect(await completions.findPair(personId, typeId)).toEqual({
			id,
			completionDate: '2026-02-01',
			expirationDate: '2027-02-01'
		});

		expect(await completions.findResource(randomUUID())).toBeNull();
		expect(await completions.findResource(foreignId)).toBeNull();
		expect(await completions.findPair(personId, otherType)).toBeNull();
		expect(await completions.findPair(foreignPerson, foreignType)).toBeNull();
	});

	it('lists the records of a Person with their dates and notes, and a Person with none gets an empty list', async () => {
		const org = await completionOrganization();
		const completions = await org.completions('view');
		const [person, nobody] = [await org.addPerson('Person'), await org.addPerson('Nobody')];
		const [first, second] = await org.addTypes(2);
		const firstId = await org.seedRecord(person, first, { completion_date: '2026-03-01', notes: 'One' });
		const secondId = await org.seedRecord(person, second, { expiration_date: '2027-03-01' });

		const listed = await completions.listPersonCompletions(person);
		const exported = await completions.listPersonExportFacts(person);

		expect(listed.map((row) => row.id)).toEqual([firstId, secondId].sort());
		expect(listed.find((row) => row.id === firstId)).toMatchObject({
			personnelId: person,
			trainingTypeId: first,
			completionDate: '2026-03-01',
			notes: 'One',
			certificateUrl: null
		});
		expect(exported).toHaveLength(2);
		expect(exported).toContainEqual({
			trainingTypeId: second,
			completionDate: null,
			expirationDate: '2027-03-01',
			notes: null
		});
		expect(await completions.listPersonCompletions(nobody)).toEqual([]);
		expect(await completions.listPersonExportFacts(nobody)).toEqual([]);
	});

	it('lists the pairs asked for and no others', async () => {
		const org = await completionOrganization();
		const completions = await org.completions('view');
		const [first, second, third] = await org.addPeople(3);
		const [typeA, typeB] = await org.addTypes(2);
		const wanted = await org.seedRecord(first, typeA, { completion_date: '2026-04-01' });
		await org.seedRecord(second, typeA);
		await org.seedRecord(first, typeB);

		expect(await completions.listPairReferences([first, third], [typeA])).toEqual([
			{ id: wanted, personnelId: first, trainingTypeId: typeA, completionDate: '2026-04-01', expirationDate: null }
		]);
		expect(await completions.listPairReferences([], [typeA])).toEqual([]);
	});

	it('lists the history of a Person with each superseded record and no one else’s', async () => {
		const org = await completionOrganization();
		const completions = await org.completions('view');
		const [person, other] = [await org.addPerson('Person'), await org.addPerson('Other')];
		const [typeId] = await org.addTypes(1);
		const id = await org.seedHistory(person, typeId, { completion_date: '2025-01-01', notes: 'Old' });
		await org.seedHistory(other, typeId, { completion_date: '2025-02-02' });

		expect(await completions.listPersonHistory(person)).toEqual([
			{
				id,
				personnelId: person,
				trainingTypeId: typeId,
				completionDate: '2025-01-01',
				expirationDate: null,
				notes: 'Old',
				certificateUrl: null,
				supersededAt: expect.any(String)
			}
		]);
		expect(await completions.findEntry('history', id)).toEqual({
			personnelId: person,
			trainingTypeId: typeId,
			completionDate: '2025-01-01',
			expirationDate: null,
			notes: 'Old',
			certificateUrl: null
		});
	});

	it('finds an entry of either kind and nothing for a missing, foreign or other-kind id', async () => {
		const org = await completionOrganization();
		const other = await completionOrganization();
		const completions = await org.completions('view');
		const person = await org.addPerson('Person');
		const [typeId] = await org.addTypes(1);
		const currentId = await org.seedRecord(person, typeId, { notes: 'Now' });
		const historyId = await org.seedHistory(person, typeId);
		const foreign = await other.seedRecord(await other.addPerson('Foreign'), (await other.addTypes(1))[0]);

		expect(await completions.findEntry('current', currentId)).toMatchObject({ personnelId: person, notes: 'Now' });
		expect(await completions.findEntry('history', historyId)).toMatchObject({ personnelId: person });
		expect(await completions.findEntry('history', currentId)).toBeNull();
		expect(await completions.findEntry('current', historyId)).toBeNull();
		expect(await completions.findEntry('current', randomUUID())).toBeNull();
		expect(await completions.findEntry('current', foreign)).toBeNull();
	});

	describe('reads for the whole Organization', () => {
		it('lists every record past one page, by id, with the notes and certificate', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('view');
			const [people, types] = [await org.addPeople(21), await org.addTypes(51)];
			const pairs = people.flatMap((person) => types.map((type): [string, string] => [person, type]));
			const ids = await org.seedRecords(pairs, { notes: 'Seeded' });

			const listed = await completions.listCompletions();
			const referenced = await completions.listPairReferences(people, types);

			expect(listed).toHaveLength(1071);
			expect(listed.map((row) => row.id)).toEqual([...ids].sort());
			expect(referenced.map((row) => row.id)).toEqual([...ids].sort());
			expect(listed[0]).toEqual({
				id: listed[0].id,
				personnelId: expect.any(String),
				trainingTypeId: expect.any(String),
				completionDate: null,
				expirationDate: null,
				notes: 'Seeded',
				certificateUrl: null
			});
		});

		it('lists every record and history entry of one Person past one page', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('view');
			const person = await org.addPerson('Busy');
			const types = await org.addTypes(1001);
			const ids = await org.seedRecords(types.map((type): [string, string] => [person, type]));
			const historyIds = await org.seedManyHistory(person, types);

			const records = await completions.listPersonCompletions(person);
			const exported = await completions.listPersonExportFacts(person);
			const history = await completions.listPersonHistory(person);

			expect(records.map((row) => row.id)).toEqual([...ids].sort());
			expect(exported.map((fact) => fact.trainingTypeId).sort()).toEqual([...types].sort());
			expect(history.map((entry) => entry.id)).toEqual([...historyIds].sort());
		});

		it('lists the readiness facts of the people and types in scope, however many, and no others', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('view');
			const [people, types] = [await org.addPeople(51), await org.addTypes(51)];
			const outsider = await org.addPerson('Outsider');
			const [skipped] = await org.addTypes(1);
			const kept: [string, string][] = [
				[people[0], types[0]],
				[people[0], types[50]],
				[people[50], types[0]],
				[people[50], types[50]],
				[people[25], types[25]]
			];
			await org.seedRecords(kept, { completion_date: '2026-05-01', expiration_date: '2027-05-01' });
			await org.seedRecords([
				[people[0], skipped],
				[outsider, types[0]]
			]);
			const fact = (pair: [string, string]) => ({
				personnelId: pair[0],
				trainingTypeId: pair[1],
				completionDate: '2026-05-01',
				expirationDate: '2027-05-01'
			});

			const scoped = await completions.listReadinessCompletions({ personnelIds: people, trainingTypeIds: types });
			const doubled = await completions.listReadinessCompletions({
				personnelIds: [...people, people[0]],
				trainingTypeIds: [...types, types[0]]
			});

			expect(scoped).toHaveLength(5);
			expect(scoped).toEqual(expect.arrayContaining(kept.map(fact)));
			expect(doubled).toHaveLength(5);
		});

		it('keeps every type of a Person, archived ones too, when the scope names no types', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('view');
			const [person, other] = [await org.addPerson('Person'), await org.addPerson('Other')];
			const [active] = await org.addTypes(1);
			const [archived] = await org.addTypes(1, { archived: true });
			await org.seedRecords([
				[person, active],
				[person, archived],
				[other, active]
			]);

			const facts = await completions.listReadinessCompletions({ personnelIds: [person] });

			expect(facts.map((fact) => fact.trainingTypeId).sort()).toEqual([active, archived].sort());
			expect(facts.every((fact) => fact.personnelId === person)).toBe(true);
		});

		it('answers an empty scope with no facts', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('view');
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			await org.seedRecord(person, typeId);

			expect(await completions.listReadinessCompletions({ personnelIds: [person], trainingTypeIds: [] })).toEqual([]);
			expect(await completions.listReadinessCompletions({ personnelIds: [] })).toEqual([]);
			expect(await completions.listReadinessCompletions({ personnelIds: [], trainingTypeIds: [typeId] })).toEqual([]);
		});
	});

	describe('edits', () => {
		it('patches the fields it is given, moves the update time, and keeps the rest', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('operate');
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const id = await org.seedRecord(person, typeId, {
				completion_date: '2026-01-01',
				expiration_date: '2027-01-01',
				notes: 'Keep'
			});
			const before = await org.stored(id);

			const patched = await completions.patchRecord(id, { notes: 'Changed', updatedAt: '2026-06-01T12:00:00.000Z' });

			expect(patched).toMatchObject({
				id,
				personnelId: person,
				trainingTypeId: typeId,
				completionDate: '2026-01-01',
				expirationDate: '2027-01-01',
				notes: 'Changed',
				created_at: before?.created_at
			});
			expect(new Date(patched.updated_at).toISOString()).toBe('2026-06-01T12:00:00.000Z');
			expect(await org.storedHistory(person, typeId)).toEqual([]);
		});

		it('files the dates it replaces as history, whatever they were, and not a change of notes alone', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('operate');
			const person = await org.addPerson('Person');
			const [datedType, undatedType] = await org.addTypes(2);
			const dated = await org.seedRecord(person, datedType, {
				completion_date: '2026-01-01',
				expiration_date: '2027-01-01',
				notes: 'Was'
			});
			const undated = await org.seedRecord(person, undatedType);
			const touch = { updatedAt: '2026-06-01T12:00:00.000Z' };

			await completions.patchRecord(dated, { notes: 'Notes only', ...touch });
			expect(await org.storedHistory(person, datedType)).toEqual([]);

			await completions.patchRecord(dated, { completionDate: '2026-06-01', expirationDate: '2027-06-01', ...touch });
			await completions.patchRecord(undated, { completionDate: '2026-07-01', ...touch });

			expect(await org.storedHistory(person, datedType)).toEqual([
				{ completion_date: '2026-01-01', expiration_date: '2027-01-01', notes: 'Notes only' }
			]);
			expect(await org.storedHistory(person, undatedType)).toEqual([
				{ completion_date: null, expiration_date: null, notes: null }
			]);
			expect(await org.stored(dated)).toMatchObject({ completion_date: '2026-06-01', notes: 'Notes only' });
		});

		it('refuses to patch a missing, foreign or viewer-owned record and changes nothing', async () => {
			const org = await completionOrganization();
			const other = await completionOrganization();
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const id = await org.seedRecord(person, typeId, { notes: 'Kept' });
			const foreign = await other.seedRecord(await other.addPerson('Foreign'), (await other.addTypes(1))[0], {
				notes: 'Foreign'
			});
			const change = { notes: 'Lost', updatedAt: '2026-06-01T12:00:00.000Z' };

			await expect((await org.completions('operate')).patchRecord(randomUUID(), change)).rejects.toThrow();
			await expect((await org.completions('operate')).patchRecord(foreign, change)).rejects.toThrow();
			await expect((await org.completions('view')).patchRecord(id, change)).rejects.toThrow();

			expect((await org.stored(id))?.notes).toBe('Kept');
			expect((await other.stored(foreign))?.notes).toBe('Foreign');
		});

		it('corrects a current record in place without filing history, and returns the saved row', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('operate');
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const id = await org.seedRecord(person, typeId, { completion_date: '2026-01-01', notes: 'Typo' });

			const corrected = await completions.correctEntry('current', id, {
				completionDate: '2026-01-02',
				expirationDate: '2027-01-02',
				notes: 'Fixed'
			});

			expect(Object.keys(corrected ?? {}).sort()).toEqual(savedFields);
			expect(corrected).toMatchObject({
				id,
				personnelId: person,
				completionDate: '2026-01-02',
				expirationDate: '2027-01-02',
				notes: 'Fixed'
			});
			expect(await org.storedHistory(person, typeId)).toEqual([]);
		});

		it('corrects a history entry, and answers null for a missing, foreign or viewer-owned one', async () => {
			const org = await completionOrganization();
			const other = await completionOrganization();
			const completions = await org.completions('operate');
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const historyId = await org.seedHistory(person, typeId, { completion_date: '2025-01-01', notes: 'Typo' });
			const currentId = await org.seedRecord(person, typeId, { notes: 'Now' });
			const foreign = await other.seedRecord(await other.addPerson('Foreign'), (await other.addTypes(1))[0]);
			const fix = { completionDate: '2025-01-02', expirationDate: null, notes: 'Fixed' };

			expect(await completions.correctEntry('history', historyId, fix)).toEqual({
				id: historyId,
				personnelId: person,
				trainingTypeId: typeId,
				completionDate: '2025-01-02',
				expirationDate: null,
				notes: 'Fixed',
				certificateUrl: null,
				supersededAt: expect.any(String)
			});

			expect(await completions.correctEntry('history', randomUUID(), fix)).toBeNull();
			expect(await completions.correctEntry('current', randomUUID(), fix)).toBeNull();
			expect(await completions.correctEntry('current', foreign, fix)).toBeNull();
			expect(await completions.correctEntry('history', currentId, fix)).toBeNull();
			expect(await (await org.completions('view')).correctEntry('current', currentId, fix)).toBeNull();
			expect((await org.stored(currentId))?.notes).toBe('Now');
			expect((await other.stored(foreign))?.completion_date).toBeNull();
		});

		it('upserts a completion: inserts a new pair, updates an existing one in place, keeps its certificate', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('operate');
			const person = await org.addPerson('Person');
			const [fresh, existing] = await org.addTypes(2);
			const certificate = `${org.orgId}/personnel/${person}/training-certificates/range.pdf`;
			const id = await org.seedRecord(person, existing, {
				completion_date: '2026-01-01',
				expiration_date: '2027-01-01',
				notes: 'Was',
				certificate_url: certificate
			});
			const touch = '2026-06-01T12:00:00.000Z';

			const saved = await completions.upsertCompleted([
				{
					personnelId: person,
					trainingTypeId: fresh,
					completionDate: '2026-06-01',
					expirationDate: '2027-06-01',
					notes: null,
					updatedAt: touch
				},
				{
					personnelId: person,
					trainingTypeId: existing,
					completionDate: '2026-06-02',
					expirationDate: '2027-06-02',
					notes: 'Now',
					updatedAt: touch
				}
			]);

			expect(saved).toHaveLength(2);
			expect(saved.find((row) => row.id === id)).toMatchObject({
				completionDate: '2026-06-02',
				expirationDate: '2027-06-02',
				notes: 'Now',
				certificateUrl: certificate
			});
			expect(await org.stored(id)).toMatchObject({ certificate_url: certificate, notes: 'Now' });
			expect(saved.find((row) => row.trainingTypeId === fresh)).toMatchObject({
				completionDate: '2026-06-01',
				notes: null
			});
			expect(await org.storedCount()).toBe(2);
			expect(await org.storedHistory(person, existing)).toEqual([
				{ completion_date: '2026-01-01', expiration_date: '2027-01-01', notes: 'Was' }
			]);
			expect(await org.storedHistory(person, fresh)).toEqual([]);
		});

		it('refuses an upsert for a viewer or for a Person of another Organization, and saves none of the rows', async () => {
			const org = await completionOrganization();
			const other = await completionOrganization();
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const foreignPerson = await other.addPerson('Foreign');
			const row = (personnelId: string) => ({
				personnelId,
				trainingTypeId: typeId,
				completionDate: '2026-06-01',
				expirationDate: null,
				notes: null,
				updatedAt: '2026-06-01T12:00:00.000Z'
			});

			await expect((await org.completions('view')).upsertCompleted([row(person)])).rejects.toThrow();
			await expect(
				(await org.completions('operate')).upsertCompleted([row(person), row(foreignPerson)])
			).rejects.toThrow();

			expect(await org.storedCount()).toBe(0);
			expect(await other.storedCount()).toBe(0);
		});
	});

	describe('deletes', () => {
		it('lets a configurator delete a record, once, and files nothing as history', async () => {
			const org = await completionOrganization();
			const completions = await org.completions('configure');
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const id = await org.seedRecord(person, typeId, { completion_date: '2026-01-01' });

			await completions.deleteRecord(id);
			await completions.deleteRecord(id);
			await completions.deleteRecord(randomUUID());

			expect(await org.stored(id)).toBeNull();
			expect(await org.storedHistory(person, typeId)).toEqual([]);
		});

		it('leaves the record in place for an operator and a viewer, without an error', async () => {
			const org = await completionOrganization();
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const id = await org.seedRecord(person, typeId);

			for (const level of ['operate', 'view'] as const) await (await org.completions(level)).deleteRecord(id);

			expect(await org.stored(id)).not.toBeNull();
		});
	});

	describe('access', () => {
		it('shows a member without Training no records and no history', async () => {
			const org = await completionOrganization();
			const person = await org.addPerson('Person');
			const [typeId] = await org.addTypes(1);
			const id = await org.seedRecord(person, typeId);
			const historyId = await org.seedHistory(person, typeId);
			const outsider = await org.completions('none');

			expect(await outsider.listCompletions()).toEqual([]);
			expect(await outsider.listReadinessCompletions({ personnelIds: [person] })).toEqual([]);
			expect(await outsider.findResource(id)).toBeNull();
			expect(await outsider.findPair(person, typeId)).toBeNull();
			expect(await outsider.listPersonCompletions(person)).toEqual([]);
			expect(await outsider.listPersonHistory(person)).toEqual([]);
			expect(await outsider.findEntry('history', historyId)).toBeNull();
		});

		it('keeps a member of two Organizations to the one the adapter was opened for', async () => {
			const org = await completionOrganization();
			const other = await completionOrganization();
			const completions = createSupabaseTrainingCompletionPersistence(
				await db.signInMember([org.orgId, other.orgId], { lane: 'training', level: 'configure' }),
				org.orgId
			);
			const person = await org.addPerson('Own');
			const [typeId] = await org.addTypes(1);
			const own = await org.seedRecord(person, typeId);
			const foreignPerson = await other.addPerson('Foreign');
			const [foreignType] = await other.addTypes(1);
			const foreign = await other.seedRecord(foreignPerson, foreignType, { notes: 'Foreign' });
			const foreignHistory = await other.seedHistory(foreignPerson, foreignType);
			const change = { notes: 'Lost', updatedAt: '2026-06-01T12:00:00.000Z' };

			expect((await completions.listCompletions()).map((row) => row.id)).toEqual([own]);
			expect(await completions.listReadinessCompletions({ personnelIds: [person, foreignPerson] })).toHaveLength(1);
			expect(await completions.findResource(foreign)).toBeNull();
			expect(await completions.findPair(foreignPerson, foreignType)).toBeNull();
			expect(await completions.listPairReferences([foreignPerson], [foreignType])).toEqual([]);
			expect(await completions.listPersonCompletions(foreignPerson)).toEqual([]);
			expect(await completions.listPersonHistory(foreignPerson)).toEqual([]);
			expect(await completions.findEntry('history', foreignHistory)).toBeNull();
			expect(
				await completions.correctEntry('current', foreign, {
					completionDate: null,
					expirationDate: null,
					notes: 'Lost'
				})
			).toBeNull();
			await expect(completions.patchRecord(foreign, change)).rejects.toThrow();
			await completions.deleteRecord(foreign);

			expect(await other.stored(foreign)).toMatchObject({ notes: 'Foreign' });
		});
	});
});
