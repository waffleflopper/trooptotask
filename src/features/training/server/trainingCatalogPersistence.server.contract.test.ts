import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { TablesInsert } from '$lib/server/database.types';
import { createSupabaseTrainingCatalogPersistence } from './trainingCatalogPersistence.server';
import {
	TRAINING_TYPE_HAS_RECORDS_MESSAGE,
	TRAINING_TYPE_NAME_EXISTS_MESSAGE,
	TRAINING_TYPE_ORDER_CHANGED_MESSAGE,
	TRAINING_TYPE_ORDER_INVALID_MESSAGE
} from './trainingPersistenceMapping.server';

type TypeRow = Omit<TablesInsert<'training_types'>, 'organization_id'>;

const NO_CONFIGURE = 'You do not have access to configure Training';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const uniqueName = () => `Type ${randomUUID()}`;

async function trainingOrganization() {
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

	async function seedTypes(rows: TypeRow[]) {
		const saved = await must(
			db.service
				.from('training_types')
				.insert(rows.map((row) => ({ ...row, organization_id: orgId })))
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	return {
		orgId,
		addPerson,
		seedTypes,
		async catalog(level: CapabilityLevel) {
			return createSupabaseTrainingCatalogPersistence(await memberAt(level), orgId);
		},
		async userId(level: CapabilityLevel) {
			const { data } = await (await memberAt(level)).auth.getSession();
			return data.session!.user.id;
		},
		async seedType(row: Partial<TypeRow> = {}) {
			const [id] = await seedTypes([{ name: uniqueName(), ...row }]);
			return id;
		},
		async seedViews(names: string[], createdBy: string) {
			const saved = await must(
				db.service
					.from('training_views')
					.insert(names.map((name) => ({ organization_id: orgId, name, created_by: createdBy })))
					.select('id')
			);
			return saved.map(({ id }) => id);
		},
		async seedRecord(personnelId: string, trainingTypeId: string) {
			await must(
				db.service
					.from('personnel_trainings')
					.insert({ organization_id: orgId, personnel_id: personnelId, training_type_id: trainingTypeId })
			);
		},
		async seedHistory(personnelId: string, trainingTypeId: string) {
			await must(
				db.service
					.from('personnel_training_history')
					.insert({ organization_id: orgId, personnel_id: personnelId, training_type_id: trainingTypeId })
			);
		},
		async stored(id: string) {
			return must(db.service.from('training_types').select('*').eq('id', id).maybeSingle());
		},
		async storedView(id: string) {
			return must(db.service.from('training_views').select('*').eq('id', id).maybeSingle());
		},
		async positions(ids: string[]) {
			const rows = await must(db.service.from('training_types').select('id, sort_order').in('id', ids));
			return Object.fromEntries(rows.map((row) => [row.id, row.sort_order]));
		}
	};
}

const savedTypeFields = [
	'id',
	'name',
	'description',
	'expirationMonths',
	'warningDaysYellow',
	'warningDaysOrange',
	'appliesToRoles',
	'appliesToMos',
	'appliesToRanks',
	'excludedRoles',
	'excludedMos',
	'excludedRanks',
	'color',
	'sortOrder',
	'expirationDateOnly',
	'canBeExempted',
	'exemptPersonnelIds',
	'isOptional',
	'archivedAt',
	'organization_id',
	'created_at'
].sort();

describe('Training types in Postgres', () => {
	it('creates a type in its own Organization with the database defaults', async () => {
		const org = await trainingOrganization();
		const catalog = await org.catalog('configure');

		const created = await catalog.createType({ name: 'Annual Safety' });

		expect(Object.keys(created).sort()).toEqual(savedTypeFields);
		expect(created).toMatchObject({
			organization_id: org.orgId,
			name: 'Annual Safety',
			description: null,
			expirationMonths: null,
			warningDaysYellow: 60,
			warningDaysOrange: 30,
			appliesToRoles: [],
			appliesToMos: [],
			appliesToRanks: [],
			excludedRoles: [],
			excludedMos: [],
			excludedRanks: [],
			color: '#6b7280',
			sortOrder: 0,
			expirationDateOnly: false,
			canBeExempted: false,
			exemptPersonnelIds: [],
			isOptional: false,
			archivedAt: null
		});
		expect(await catalog.listTypes()).toEqual([created]);
	});

	it('saves every field it is given', async () => {
		const org = await trainingOrganization();
		const catalog = await org.catalog('configure');

		const created = await catalog.createType({
			name: 'Weapons Qualification',
			description: 'Yearly range day',
			expirationMonths: 12,
			warningDaysYellow: 90,
			warningDaysOrange: 45,
			appliesToRoles: ['Medic'],
			appliesToMos: ['68W'],
			appliesToRanks: ['SGT'],
			excludedRoles: ['Clerk'],
			excludedMos: ['92Y'],
			excludedRanks: ['COL'],
			color: '#123456',
			sortOrder: 7,
			expirationDateOnly: true,
			canBeExempted: true,
			isOptional: true
		});

		expect(created).toMatchObject({
			name: 'Weapons Qualification',
			description: 'Yearly range day',
			expirationMonths: 12,
			warningDaysYellow: 90,
			warningDaysOrange: 45,
			appliesToRoles: ['Medic'],
			appliesToMos: ['68W'],
			appliesToRanks: ['SGT'],
			excludedRoles: ['Clerk'],
			excludedMos: ['92Y'],
			excludedRanks: ['COL'],
			color: '#123456',
			sortOrder: 7,
			expirationDateOnly: true,
			canBeExempted: true,
			isOptional: true,
			archivedAt: null
		});
	});

	it('refuses a second type with the same name, on create and on rename, in one Organization only', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const annual = await catalog.createType({ name: 'Annual' });
		const taken = { status: 409, message: TRAINING_TYPE_NAME_EXISTS_MESSAGE };

		await expect(catalog.createType({ name: 'Annual' })).rejects.toMatchObject(taken);
		const lower = await catalog.createType({ name: 'annual' });
		await expect(catalog.patchType(lower.id, { name: 'Annual' })).rejects.toMatchObject(taken);
		expect(await (await other.catalog('configure')).createType({ name: 'Annual' })).toMatchObject({ name: 'Annual' });

		expect((await catalog.findTypeByName('Annual'))?.id).toBe(annual.id);
		expect((await catalog.findTypeByName('annual'))?.id).toBe(lower.id);
		expect(await catalog.findTypeByName('ANNUAL')).toBeNull();
		expect((await org.stored(lower.id))?.name).toBe('annual');
	});

	it('lists every type past one page, by position then id, and none from another Organization', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const tied = await org.seedTypes(Array.from({ length: 1001 }, (_, index) => ({ name: `Tied ${index}` })));
		const [later] = await org.seedTypes([
			{ name: 'Later', sort_order: 5, applies_to_ranks: ['SGT'], excluded_ranks: ['SPC'] }
		]);
		await other.seedType({ applies_to_ranks: ['GEN'] });

		const listed = await catalog.listTypes();
		const labels = await catalog.listTypeLabels();
		const references = await catalog.listRankApplicabilityReferences();

		expect(listed.map((type) => type.id)).toEqual([...tied.sort(), later]);
		expect(labels.map((label) => label.id)).toEqual([...tied, later].sort());
		expect(references).toHaveLength(1002);
		expect(references).toContainEqual({ appliesToRanks: ['SGT'], excludedRanks: ['SPC'] });
		expect(references).not.toContainEqual(expect.objectContaining({ appliesToRanks: ['GEN'] }));
	});

	it('lists labels with the timing fields, archived types included', async () => {
		const org = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedType({ name: 'Annual', expiration_months: 12, expiration_date_only: true });
		await catalog.setTypeArchived(id, true);

		expect(await catalog.listTypeLabels()).toEqual([
			{ id, name: 'Annual', expirationMonths: 12, expirationDateOnly: true }
		]);
		expect(await catalog.listTypes()).toMatchObject([{ id, archivedAt: expect.any(String) }]);
	});

	it('finds a type by name, id and timing, and nothing for a missing or foreign type', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedType({
			name: 'Weapons',
			expiration_months: 12,
			expiration_date_only: true,
			can_be_exempted: true
		});
		const foreign = await other.seedType({ name: 'Foreign' });

		expect(await catalog.findTypeByName('Weapons')).toMatchObject({ id, name: 'Weapons' });
		expect(await catalog.findTypeId(id)).toEqual({ id });
		expect(await catalog.findTypeTiming(id)).toEqual({ expirationMonths: 12, expirationDateOnly: true });
		expect(await catalog.listTypeImportReferences([id, foreign, randomUUID()])).toEqual([
			{ id, expirationMonths: 12, expirationDateOnly: true, canBeExempted: true, exemptPersonnelIds: [] }
		]);
		expect(await catalog.listTypeImportReferences([])).toEqual([]);

		expect(await catalog.findTypeByName('Foreign')).toBeNull();
		for (const missing of [foreign, randomUUID()]) {
			expect(await catalog.findTypeId(missing)).toBeNull();
			expect(await catalog.findTypeTiming(missing)).toBeNull();
		}
	});

	it('patches only the fields it is given and answers null for a missing or foreign type', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedType({
			name: 'Annual',
			expiration_months: 12,
			color: '#112233',
			applies_to_roles: ['Medic']
		});
		const foreign = await other.seedType({ name: 'Annual' });
		const before = await org.stored(id);

		const patched = await catalog.patchType(id, {
			description: 'Edited',
			expirationMonths: null,
			appliesToRanks: ['SGT']
		});

		expect(patched).toMatchObject({
			id,
			name: 'Annual',
			description: 'Edited',
			expirationMonths: null,
			color: '#112233',
			appliesToRoles: ['Medic'],
			appliesToRanks: ['SGT'],
			sortOrder: before?.sort_order,
			created_at: before?.created_at
		});
		expect(await catalog.patchType(randomUUID(), { name: 'Lost' })).toBeNull();
		expect(await catalog.patchType(foreign, { name: 'Lost' })).toBeNull();
		expect((await other.stored(foreign))?.name).toBe('Annual');
	});

	it('answers null for an edit that changes nothing, as for a missing type, and leaves the type active', async () => {
		const org = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedType({ name: 'Annual' });

		expect(await catalog.patchType(id, {})).toBeNull();

		expect(await org.stored(id)).toMatchObject({ name: 'Annual', archived_at: null });
	});

	it('archives and restores a type, keeps the first archive time, and edits it only while it is active', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedType({ name: 'Annual' });
		const foreign = await other.seedType();

		const archived = await catalog.setTypeArchived(id, true);
		const repeated = await catalog.setTypeArchived(id, true);
		const edit = await catalog.patchType(id, { name: 'Edited' });

		expect(archived?.archivedAt).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/));
		expect(repeated?.archivedAt).toBe(archived?.archivedAt);
		expect(edit).toBeNull();
		expect((await org.stored(id))?.name).toBe('Annual');

		expect(await catalog.setTypeArchived(id, false)).toMatchObject({ id, archivedAt: null });
		expect(await catalog.patchType(id, { name: 'Edited' })).toMatchObject({ name: 'Edited' });
		expect(await catalog.setTypeArchived(randomUUID(), true)).toBeNull();
		expect(await catalog.setTypeArchived(foreign, true)).toBeNull();
		expect((await other.stored(foreign))?.archived_at).toBeNull();
	});

	it('deletes a type with no records and refuses one that a current or history record uses', async () => {
		const org = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const personId = await org.addPerson('Person');
		const unused = await org.seedType();
		const current = await org.seedType();
		const history = await org.seedType();
		const archived = await org.seedType();
		await org.seedRecord(personId, current);
		await org.seedHistory(personId, history);
		await org.seedRecord(personId, archived);
		await catalog.setTypeArchived(archived, true);

		await catalog.deleteType(unused);
		await catalog.deleteType(unused);
		expect(await org.stored(unused)).toBeNull();

		for (const id of [current, history, archived]) {
			await expect(catalog.deleteType(id)).rejects.toMatchObject({
				status: 409,
				message: TRAINING_TYPE_HAS_RECORDS_MESSAGE
			});
			expect(await org.stored(id)).not.toBeNull();
		}
	});

	it('counts current and history records per type, zero for an unused one, in its own Organization', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const [first, second] = [await org.addPerson('First'), await org.addPerson('Second')];
		const busy = await org.seedType();
		const unused = await org.seedType();
		const archived = await org.seedType();
		await org.seedRecord(first, busy);
		await org.seedRecord(second, busy);
		await org.seedHistory(first, busy);
		await org.seedRecord(first, archived);
		await catalog.setTypeArchived(archived, true);
		const foreignPerson = await other.addPerson('Foreign');
		await other.seedRecord(foreignPerson, await other.seedType());

		expect(await catalog.countTypeRecords()).toEqual({ [busy]: 3, [unused]: 0, [archived]: 1 });
		for (const level of ['operate', 'view'] as const) {
			await expect((await org.catalog(level)).countTypeRecords()).rejects.toMatchObject({
				status: 403,
				message: NO_CONFIGURE
			});
		}
	});

	describe('order', () => {
		async function orderedTypes() {
			const org = await trainingOrganization();
			const catalog = await org.catalog('configure');
			const [a, b, c, archived] = await org.seedTypes([
				{ name: 'A', sort_order: 10 },
				{ name: 'B', sort_order: 20 },
				{ name: 'C', sort_order: 30 },
				{ name: 'Archived', sort_order: 5 }
			]);
			await catalog.setTypeArchived(archived, true);
			return { org, catalog, a, b, c, archived };
		}

		it('numbers the active types from zero in the chosen order and leaves archived and foreign types alone', async () => {
			const { org, catalog, a, b, c, archived } = await orderedTypes();
			const other = await trainingOrganization();
			const foreign = await other.seedType({ sort_order: 99 });

			await catalog.setTypeOrder([c, a, b], [a, b, c]);

			expect(await org.positions([a, b, c, archived])).toEqual({ [c]: 0, [a]: 1, [b]: 2, [archived]: 5 });
			expect((await catalog.listTypes()).map((type) => type.id)).toEqual([c, a, b, archived]);
			expect((await other.positions([foreign]))[foreign]).toBe(99);
		});

		it('answers a repeat of the saved order without reading the expected order, and an empty catalog', async () => {
			const { catalog, a, b, c } = await orderedTypes();
			await catalog.setTypeOrder([c, a, b], [a, b, c]);

			await expect(catalog.setTypeOrder([c, a, b], [b, a, c])).resolves.toBeUndefined();
			await expect(
				(await (await trainingOrganization()).catalog('configure')).setTypeOrder([], [])
			).resolves.toBeUndefined();
		});

		it('refuses a stale expected order with 409 and changes nothing', async () => {
			const { org, catalog, a, b, c } = await orderedTypes();
			const before = await org.positions([a, b, c]);

			await expect(catalog.setTypeOrder([c, a, b], [b, a, c])).rejects.toMatchObject({
				status: 409,
				message: TRAINING_TYPE_ORDER_CHANGED_MESSAGE
			});
			await expect(catalog.setTypeOrder([c, a, b], [a, b])).rejects.toMatchObject({ status: 409 });
			expect(await org.positions([a, b, c])).toEqual(before);
		});

		it('refuses a choice that is not every active type once with 400 and changes nothing', async () => {
			const { org, catalog, a, b, c, archived } = await orderedTypes();
			const before = await org.positions([a, b, c, archived]);
			const expected = [a, b, c];

			for (const ids of [
				[c, a, a],
				[c, a],
				[c, a, randomUUID()],
				[c, a, b, archived]
			]) {
				await expect(catalog.setTypeOrder(ids, expected), ids.join()).rejects.toMatchObject({
					status: 400,
					message: TRAINING_TYPE_ORDER_INVALID_MESSAGE
				});
			}
			expect(await org.positions([a, b, c, archived])).toEqual(before);
		});

		it('denies an operator and a viewer with 403 and changes nothing', async () => {
			const { org, a, b, c } = await orderedTypes();
			const before = await org.positions([a, b, c]);

			for (const level of ['operate', 'view'] as const) {
				await expect((await org.catalog(level)).setTypeOrder([c, a, b], [a, b, c])).rejects.toMatchObject({
					status: 403,
					message: NO_CONFIGURE
				});
			}
			expect(await org.positions([a, b, c])).toEqual(before);
		});

		it('does not report a malformed id as a conflict', async () => {
			const { catalog, a } = await orderedTypes();

			const failure = await catalog.setTypeOrder(['not-a-uuid'], [a]).then(
				() => undefined,
				(error: unknown) => error
			);

			expect(failure).toMatchObject({ message: expect.stringContaining('invalid input syntax for type uuid') });
			expect(failure).not.toMatchObject({ name: 'RequestFailure' });
		});
	});

	describe('exemptions', () => {
		async function exemptibleType() {
			const org = await trainingOrganization();
			const catalog = await org.catalog('configure');
			const [first, second] = [await org.addPerson('First'), await org.addPerson('Second')];
			const typeId = await org.seedType({ can_be_exempted: true });
			return { org, catalog, first, second, typeId };
		}

		it('adds and removes one Person without rewriting the others, and a repeat changes nothing', async () => {
			const { org, catalog, first, second, typeId } = await exemptibleType();

			await catalog.setPersonExemption(typeId, first, true);
			await catalog.setPersonExemption(typeId, first, true);
			await catalog.setPersonExemption(typeId, second, true);
			expect((await org.stored(typeId))?.exempt_personnel_ids).toEqual([first, second]);

			await catalog.setPersonExemption(typeId, first, false);
			await catalog.setPersonExemption(typeId, first, false);
			expect((await org.stored(typeId))?.exempt_personnel_ids).toEqual([second]);
			expect(await catalog.findTypeId(typeId)).toEqual({ id: typeId });
		});

		it('refuses an exemption the type does not allow with 409, but still clears one already saved', async () => {
			const { org, catalog, first } = await exemptibleType();
			const closed = await org.seedType({ can_be_exempted: false, exempt_personnel_ids: [first] });

			await expect(catalog.setPersonExemption(closed, first, true)).rejects.toMatchObject({
				status: 409,
				message: 'This Training type does not allow exemptions'
			});
			await catalog.setPersonExemption(closed, first, false);
			expect((await org.stored(closed))?.exempt_personnel_ids).toEqual([]);
		});

		it('answers 404 for a missing or foreign type and a missing or foreign Person', async () => {
			const { catalog, first, typeId } = await exemptibleType();
			const other = await trainingOrganization();
			const foreignType = await other.seedType({ can_be_exempted: true });
			const foreignPerson = await other.addPerson('Foreign');
			const noType = { status: 404, message: 'This Training type is no longer available' };
			const noPerson = { status: 404, message: 'Personnel not found' };

			await expect(catalog.setPersonExemption(randomUUID(), first, true)).rejects.toMatchObject(noType);
			await expect(catalog.setPersonExemption(foreignType, first, true)).rejects.toMatchObject(noType);
			await expect(catalog.setPersonExemption(typeId, randomUUID(), true)).rejects.toMatchObject(noPerson);
			await expect(catalog.setPersonExemption(typeId, foreignPerson, true)).rejects.toMatchObject(noPerson);
			expect((await other.stored(foreignType))?.exempt_personnel_ids).toEqual([]);
		});

		it('denies an operator and a viewer with 403 and changes nothing', async () => {
			const { org, first, typeId } = await exemptibleType();

			for (const level of ['operate', 'view'] as const) {
				await expect((await org.catalog(level)).setPersonExemption(typeId, first, true)).rejects.toMatchObject({
					status: 403
				});
			}
			expect((await org.stored(typeId))?.exempt_personnel_ids).toEqual([]);
		});
	});
});

describe('Training views in Postgres', () => {
	it('creates a view for the signed-in member, with no columns until it is given some', async () => {
		const org = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const author = await org.userId('configure');
		const [first, second] = await org.seedTypes([{ name: 'First' }, { name: 'Second' }]);

		const bare = await catalog.createView({ name: 'Bare' });
		const focused = await catalog.createView({ name: 'Focus', columnIds: [second, first] });

		expect(bare).toEqual({
			id: bare.id,
			organization_id: org.orgId,
			name: 'Bare',
			columnIds: [],
			createdBy: author,
			createdAt: expect.any(String),
			updatedAt: expect.any(String)
		});
		expect(focused).toMatchObject({ name: 'Focus', columnIds: [second, first], createdBy: author });
	});

	it('lists views by name then id past one page, and none from another Organization', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const author = await org.userId('configure');
		const tied = await org.seedViews(
			Array.from({ length: 1001 }, () => 'Same'),
			author
		);
		const [last] = await org.seedViews(['Zed'], author);
		await other.seedViews(['Foreign'], await other.userId('configure'));

		expect((await catalog.listViews()).map((view) => view.id)).toEqual([...tied.sort(), last]);
	});

	it('patches the name or the columns alone, moves the update time, and answers null for a missing or foreign view', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const [type] = await org.seedTypes([{ name: 'Only' }]);
		const created = await catalog.createView({ name: 'Focus', columnIds: [type] });
		const [foreign] = await other.seedViews(['Foreign'], await other.userId('configure'));

		const renamed = await catalog.patchView(created.id, { name: 'Renamed' });
		const emptied = await catalog.patchView(created.id, { columnIds: [] });

		expect(renamed).toMatchObject({ id: created.id, name: 'Renamed', columnIds: [type], createdBy: created.createdBy });
		expect(renamed?.updatedAt).not.toBe(created.updatedAt);
		expect(emptied).toMatchObject({ name: 'Renamed', columnIds: [] });
		expect(await catalog.patchView(randomUUID(), { name: 'Lost' })).toBeNull();
		expect(await catalog.patchView(foreign, { name: 'Lost' })).toBeNull();
		expect((await other.storedView(foreign))?.name).toBe('Foreign');
	});

	it('allows two views with one name, and deletes one view once', async () => {
		const org = await trainingOrganization();
		const catalog = await org.catalog('configure');
		const first = await catalog.createView({ name: 'Same' });
		const second = await catalog.createView({ name: 'Same' });

		await catalog.deleteView(first.id);
		await catalog.deleteView(first.id);

		expect(await org.storedView(first.id)).toBeNull();
		expect((await catalog.listViews()).map((view) => view.id)).toEqual([second.id]);
	});
});

describe('Training catalog access in Postgres', () => {
	it('lets a viewer read the catalog and shows nothing to a member without Training', async () => {
		const org = await trainingOrganization();
		const author = await org.userId('configure');
		const id = await org.seedType({ name: 'Annual' });
		const [viewId] = await org.seedViews(['Focus'], author);
		const viewer = await org.catalog('view');
		const outsider = await org.catalog('none');

		expect((await viewer.listTypes()).map((type) => type.id)).toEqual([id]);
		expect((await viewer.listViews()).map((view) => view.id)).toEqual([viewId]);
		expect(await viewer.findTypeByName('Annual')).toMatchObject({ id });
		expect(await outsider.listTypes()).toEqual([]);
		expect(await outsider.listViews()).toEqual([]);
		expect(await outsider.listTypeLabels()).toEqual([]);
		expect(await outsider.findTypeByName('Annual')).toBeNull();
	});

	it('refuses an operator and a viewer every catalog write and changes nothing', async () => {
		const org = await trainingOrganization();
		const id = await org.seedType({ name: 'Annual' });
		const [viewId] = await org.seedViews(['Focus'], await org.userId('configure'));

		for (const level of ['operate', 'view'] as const) {
			const catalog = await org.catalog(level);
			await expect(catalog.createType({ name: 'Denied' })).rejects.toThrow('row-level security');
			await expect(catalog.createView({ name: 'Denied' })).rejects.toThrow('row-level security');
			expect(await catalog.patchType(id, { name: 'Denied' })).toBeNull();
			expect(await catalog.setTypeArchived(id, true)).toBeNull();
			expect(await catalog.patchView(viewId, { name: 'Denied' })).toBeNull();
			await catalog.deleteType(id);
			await catalog.deleteView(viewId);
		}
		expect(await org.stored(id)).toMatchObject({ name: 'Annual', archived_at: null });
		expect(await org.storedView(viewId)).toMatchObject({ name: 'Focus' });
		expect((await (await org.catalog('configure')).listTypes()).map((type) => type.name)).toEqual(['Annual']);
	});

	it('keeps a configurator of two Organizations to the one the adapter was opened for', async () => {
		const org = await trainingOrganization();
		const other = await trainingOrganization();
		const catalog = createSupabaseTrainingCatalogPersistence(
			await db.signInMember([org.orgId, other.orgId], { lane: 'training', level: 'configure' }),
			org.orgId
		);
		const own = await org.seedType({ name: 'Own', can_be_exempted: true });
		const foreign = await other.seedType({ name: 'Foreign', can_be_exempted: true });
		const ownPerson = await org.addPerson('Own');
		const foreignPerson = await other.addPerson('Foreign');
		const [foreignView] = await other.seedViews(['Foreign'], await other.userId('configure'));
		await other.seedRecord(foreignPerson, foreign);

		expect((await catalog.listTypes()).map((type) => type.id)).toEqual([own]);
		expect((await catalog.listTypeLabels()).map((type) => type.id)).toEqual([own]);
		expect(await catalog.listViews()).toEqual([]);
		expect(await catalog.listRankApplicabilityReferences()).toHaveLength(1);
		expect(await catalog.findTypeByName('Foreign')).toBeNull();
		expect(await catalog.findTypeId(foreign)).toBeNull();
		expect(await catalog.findTypeTiming(foreign)).toBeNull();
		expect(await catalog.listTypeImportReferences([foreign])).toEqual([]);
		expect(await catalog.countTypeRecords()).toEqual({ [own]: 0 });
		expect(await catalog.patchType(foreign, { name: 'Lost' })).toBeNull();
		expect(await catalog.setTypeArchived(foreign, true)).toBeNull();
		expect(await catalog.patchView(foreignView, { name: 'Lost' })).toBeNull();
		await catalog.deleteType(foreign);
		await catalog.deleteView(foreignView);
		await expect(catalog.setPersonExemption(foreign, ownPerson, true)).rejects.toMatchObject({ status: 404 });
		await expect(catalog.setPersonExemption(own, foreignPerson, true)).rejects.toMatchObject({ status: 404 });
		await expect(catalog.setTypeOrder([foreign], [own])).rejects.toMatchObject({ status: 400 });
		expect(await other.stored(foreign)).toMatchObject({ name: 'Foreign', archived_at: null, exempt_personnel_ids: [] });
		expect(await other.storedView(foreignView)).toMatchObject({ name: 'Foreign' });

		const created = await catalog.createType({ name: 'Created' });
		expect(created.organization_id).toBe(org.orgId);
	});
});
