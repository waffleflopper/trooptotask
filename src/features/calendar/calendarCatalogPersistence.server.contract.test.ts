import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { addDays } from '$lib/utils/dayNumber';
import {
	CALENDAR_CHANGE_NOT_SAVED_MESSAGE,
	DEVICE_DATE_MESSAGE,
	STATUS_TYPE_HAS_ENTRIES_MESSAGE,
	createSupabaseCalendarCatalogPersistence
} from './calendarCatalogPersistence.server';
import type { PoolRules } from './roster/rosterTypes';
import type { Database } from '$lib/server/database';

type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const NO_CONFIGURE = 'You do not have access to configure the Calendar';
// Fixed once per file so a run that crosses UTC midnight keeps one date throughout; the database accepts a device date one day off.
const TODAY = new Date().toISOString().slice(0, 10);
const today = () => TODAY;
const uniqueName = () => `Name ${randomUUID()}`;

async function calendarOrganization() {
	const orgId = await db.createOrganization();
	const members = new Map<CapabilityLevel, ReturnType<DisposableSupabase['signInMember']>>();

	function memberAt(level: CapabilityLevel) {
		if (!members.has(level)) members.set(level, db.signInMember(orgId, { lane: 'calendar', level }));
		return members.get(level)!;
	}

	async function userId(level: CapabilityLevel) {
		const { data } = await (await memberAt(level)).auth.getSession();
		return data.session!.user.id;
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

	return {
		orgId,
		addPerson,
		userId,
		async catalog(level: CapabilityLevel) {
			return createSupabaseCalendarCatalogPersistence(await memberAt(level), orgId, {
				admin: () => db.service,
				actorId: await userId(level)
			});
		},
		async seedStatusType({
			archived = false,
			...row
		}: { name?: string; sort_order?: number; archived?: boolean } = {}) {
			const { id } = await must(
				db.service
					.from('status_types')
					.insert({ organization_id: orgId, name: uniqueName(), ...row })
					.select('id')
					.single()
			);
			// The database stamps archived_at itself and ignores one written on insert.
			if (archived)
				await must(db.service.from('status_types').update({ archived_at: new Date().toISOString() }).eq('id', id));
			return id;
		},
		async seedEntry(statusTypeId: string) {
			const personnelId = await addPerson();
			await must(
				db.service.from('availability_entries').insert({
					organization_id: orgId,
					personnel_id: personnelId,
					status_type_id: statusTypeId,
					start_date: '2030-01-01',
					end_date: '2030-01-01'
				})
			);
		},
		async seedAssignmentType(
			row: {
				assign_to?: 'personnel' | 'group';
				sort_order?: number;
				show_on_calendar?: boolean;
				archived_at?: string;
			} = {}
		) {
			const { id } = await must(
				db.service
					.from('assignment_types')
					.insert({ organization_id: orgId, name: uniqueName(), short_name: 'CT', assign_to: 'personnel', ...row })
					.select('id')
					.single()
			);
			return id;
		},
		async seedAssignment(assignmentTypeId: string, date: string, assigneeId: string) {
			await must(
				db.service
					.from('daily_assignments')
					.insert({ organization_id: orgId, assignment_type_id: assignmentTypeId, date, assignee_id: assigneeId })
			);
		},
		async seedSpecialDay(date: string, type: 'federal-holiday' | 'org-closure' = 'org-closure', name = uniqueName()) {
			const { id } = await must(
				db.service.from('special_days').insert({ organization_id: orgId, date, name, type }).select('id').single()
			);
			return id;
		},
		async seedSwap(assignmentTypeId: string, firstDate: string, secondDate: string, holders: [string, string]) {
			const { id } = await must(
				db.service
					.from('roster_swaps')
					.insert({
						organization_id: orgId,
						assignment_type_id: assignmentTypeId,
						first_date: firstDate,
						first_held_by: holders[0],
						first_source: 'roster',
						second_date: secondDate,
						second_held_by: holders[1],
						second_source: 'roster'
					})
					.select('id')
					.single()
			);
			return id;
		},
		async setStartingNumbers(
			assignmentTypeId: string,
			formId: string,
			numbers: Array<{ personnel_id: string; track: 'all'; count: number }>
		) {
			await must(
				db.service.rpc('set_roster_starting_numbers', {
					p_actor: await userId('configure'),
					p_organization_id: orgId,
					p_assignment_type_id: assignmentTypeId,
					p_form_id: formId,
					p_today: today(),
					p_numbers: numbers,
					p_repicks: []
				})
			);
		},
		async rows<T extends 'status_types' | 'assignment_types' | 'special_days' | 'roster_forms' | 'roster_excusals'>(
			table: T,
			id?: string
		): Promise<Tables<T>[]> {
			const query = db.service
				.from(table as 'status_types')
				.select('*')
				.eq('organization_id', orgId);
			return (await must(id ? query.eq('id', id) : query)) as unknown as Tables<T>[];
		}
	};
}

async function expectUnavailable(attempt: Promise<unknown>, status: number, message: string) {
	await expect(attempt).rejects.toMatchObject({ status, message });
}

const sortOrders = (rows: Array<{ id: string; sort_order: number }>) =>
	Object.fromEntries(rows.map((row) => [row.id, row.sort_order]));

describe('Status types in Postgres', () => {
	it('creates a type after the last with the database defaults and lists them in order', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');

		const first = await catalog.createStatusType({ name: 'Leave' });
		const second = await catalog.createStatusType({
			name: 'Sick call',
			color: '#112233',
			textColor: '#000000',
			shortLabel: 'SC',
			rosterEffect: 'D'
		});
		expect(first).toMatchObject({
			name: 'Leave',
			color: '#6b7280',
			textColor: '#ffffff',
			shortLabel: null,
			rosterEffect: 'A',
			sortOrder: 0,
			archivedAt: null,
			organization_id: org.orgId
		});
		expect(second).toMatchObject({ color: '#112233', shortLabel: 'SC', rosterEffect: 'D', sortOrder: 1 });
		expect((await catalog.listStatusTypes()).map((type) => type.id)).toEqual([first.id, second.id]);
		expect((await catalog.listStatusTypeLabels()).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
			{ id: first.id, name: 'Leave' },
			{ id: second.id, name: 'Sick call' }
		]);
	});

	it('breaks sort-order ties by id and reads only its own Organization', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const tied = [await org.seedStatusType({ sort_order: 4 }), await org.seedStatusType({ sort_order: 4 })].sort();
		const first = await org.seedStatusType({ sort_order: 1 });
		await other.seedStatusType();

		expect((await (await org.catalog('view')).listStatusTypes()).map((type) => type.id)).toEqual([first, ...tied]);
	});

	it('allows two types with one name', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');

		await catalog.createStatusType({ name: 'Training' });
		expect(await catalog.createStatusType({ name: 'Training' })).toMatchObject({ name: 'Training' });
	});

	it('refuses a one-letter-too-long label and a roster effect it does not know', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');

		await expect(catalog.createStatusType({ name: 'Long', shortLabel: 'ABCD' })).rejects.toThrow(
			/status_types_short_label_length/
		);
		await expect(catalog.createStatusType({ name: 'Odd', rosterEffect: 'X' as 'A' })).rejects.toThrow(
			/status_types_roster_effect_check/
		);
	});

	it('lets only a member who configures the Calendar write status types', async () => {
		const org = await calendarOrganization();
		const id = await org.seedStatusType();

		for (const level of ['view', 'operate'] as const) {
			const catalog = await org.catalog(level);
			await expect(catalog.createStatusType({ name: 'Denied' })).rejects.toThrow(/row-level security/);
			expect(await catalog.updateStatusType(id, { name: 'Denied' })).toBeNull();
			expect(await catalog.setStatusTypeArchived(id, true)).toBeNull();
			expect(await catalog.deleteStatusType(id)).toBe(false);
			await expectUnavailable(catalog.countStatusTypeRecords(), 403, NO_CONFIGURE);
		}
		expect(await org.rows('status_types', id)).toMatchObject([{ archived_at: null }]);
		expect((await org.rows('status_types')).length).toBe(1);
	});

	it('patches only the submitted fields and leaves an archived type alone', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const { id } = await catalog.createStatusType({ name: 'Leave', color: '#111111', shortLabel: 'LV' });

		expect(await catalog.updateStatusType(id, { name: 'Pass' })).toMatchObject({
			name: 'Pass',
			color: '#111111',
			shortLabel: 'LV'
		});
		expect(await catalog.updateStatusType(id, { shortLabel: null, rosterEffect: 'U' })).toMatchObject({
			name: 'Pass',
			shortLabel: null,
			rosterEffect: 'U'
		});
		await catalog.setStatusTypeArchived(id, true);
		expect(await catalog.updateStatusType(id, { name: 'Edited while archived' })).toBeNull();
		expect(await catalog.updateStatusType(randomUUID(), { name: 'Missing' })).toBeNull();
		expect(await org.rows('status_types', id)).toMatchObject([{ name: 'Pass' }]);
	});

	it('archives and restores a type, and finds nothing in another Organization', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const foreign = await other.seedStatusType();
		const { id } = await catalog.createStatusType({ name: 'Leave' });

		const archived = await catalog.setStatusTypeArchived(id, true);
		expect(archived?.archivedAt).toEqual(expect.any(String));
		expect(await catalog.setStatusTypeArchived(id, false)).toMatchObject({ archivedAt: null });
		expect(await catalog.setStatusTypeArchived(foreign, true)).toBeNull();
		expect(await other.rows('status_types', foreign)).toMatchObject([{ archived_at: null }]);
	});

	it('counts the records of every type, zero included, and refuses to delete a type that has them', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const [used, unused] = [await org.seedStatusType(), await org.seedStatusType()];
		await org.seedEntry(used);
		await org.seedEntry(used);

		expect(await catalog.countStatusTypeRecords()).toEqual({ [used]: 2, [unused]: 0 });
		await expectUnavailable(catalog.deleteStatusType(used), 409, STATUS_TYPE_HAS_ENTRIES_MESSAGE);
		expect(await catalog.deleteStatusType(unused)).toBe(true);
		expect(await catalog.deleteStatusType(unused)).toBe(false);
		expect(await org.rows('status_types', used)).toHaveLength(1);
	});

	it('reorders the active types and ignores an archived one', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const [a, b, c] = [
			await org.seedStatusType({ sort_order: 0 }),
			await org.seedStatusType({ sort_order: 1 }),
			await org.seedStatusType({ sort_order: 2 })
		];
		const archived = await org.seedStatusType({ sort_order: 3, archived: true });

		await catalog.setStatusTypeOrder([c, a, b], [a, b, c]);
		expect((await catalog.listStatusTypes()).map((type) => type.id)).toEqual([c, a, b, archived]);
		await catalog.setStatusTypeOrder([c, a, b], [a, b, c]);
		expect((await catalog.listStatusTypes()).map((type) => type.id)).toEqual([c, a, b, archived]);
	});

	it('refuses an order that was read before another change or that leaves a type out', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const [a, b, c] = [
			await org.seedStatusType({ sort_order: 0 }),
			await org.seedStatusType({ sort_order: 1 }),
			await org.seedStatusType({ sort_order: 2 })
		];

		await expectUnavailable(catalog.setStatusTypeOrder([b, a, c], [c, b, a]), 409, CALENDAR_CHANGE_NOT_SAVED_MESSAGE);
		await expectUnavailable(catalog.setStatusTypeOrder([b, a], [a, b, c]), 400, 'Invalid Calendar configuration');
		await expectUnavailable(catalog.setStatusTypeOrder([a, a, b], [a, b, c]), 400, 'Invalid Calendar configuration');
		expect(sortOrders(await org.rows('status_types'))).toEqual({ [a]: 0, [b]: 1, [c]: 2 });
		await expectUnavailable((await org.catalog('operate')).setStatusTypeOrder([b, a, c], [a, b, c]), 403, NO_CONFIGURE);
	});
});

describe('Assignment types in Postgres', () => {
	const pool: PoolRules = { rank: { from: 'SPC', to: 'SSG' }, mos: ['68W'], role: [], groupIds: [] };

	it('creates a type after the last, with its roster rules, and opens a DA 6 form for a Person type', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');

		const duty = await catalog.createAssignmentType({
			name: 'CQ',
			shortName: 'CQ',
			assignTo: 'personnel',
			poolRules: pool,
			weekendMode: 'separate'
		});
		const detail = await catalog.createAssignmentType({
			name: 'Detail',
			shortName: 'DT',
			assignTo: 'group',
			color: '#123456'
		});
		expect(duty).toMatchObject({
			name: 'CQ',
			assignTo: 'personnel',
			color: '#6b7280',
			sortOrder: 0,
			poolRules: pool,
			weekendMode: 'separate',
			showOnCalendar: false,
			excusals: [],
			organization_id: org.orgId
		});
		expect(detail).toMatchObject({
			assignTo: 'group',
			color: '#123456',
			sortOrder: 1,
			poolRules: null,
			weekendMode: 'same'
		});

		const forms = await org.rows('roster_forms');
		expect(forms).toMatchObject([
			{ assignment_type_id: duty.id, starts_on: today(), ends_on: null, rules: { pool, weekendMode: 'separate' } }
		]);
		expect((await catalog.listAssignmentTypes()).map((type) => type.id)).toEqual([duty.id, detail.id]);
	});

	it('lists types by sort order then id, with only the open excusals, and reads only its own Organization', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const [first, tiedA, tiedB] = [
			await org.seedAssignmentType({ sort_order: 1, assign_to: 'group' }),
			await org.seedAssignmentType({ sort_order: 5, assign_to: 'group' }),
			await org.seedAssignmentType({ sort_order: 5, assign_to: 'group' })
		];
		await other.seedAssignmentType();
		const withExcusal = await org.seedAssignmentType({ sort_order: 9 });
		const person = await org.addPerson();
		await must(
			db.service.from('roster_excusals').insert([
				{
					organization_id: org.orgId,
					assignment_type_id: withExcusal,
					personnel_id: person,
					reason: 'Open',
					starts_on: '2030-01-01'
				},
				{
					organization_id: org.orgId,
					assignment_type_id: withExcusal,
					personnel_id: await org.addPerson(),
					reason: 'Ended',
					starts_on: '2030-01-01',
					ends_on: '2030-01-05'
				}
			])
		);

		const listed = await catalog.listAssignmentTypes();
		expect(listed.map((type) => type.id)).toEqual([first, ...[tiedA, tiedB].sort(), withExcusal]);
		expect(listed.at(-1)?.excusals).toEqual([{ personId: person, reason: 'Open', startsOn: '2030-01-01' }]);
		expect(
			await catalog.listAssignmentTypeTargets([
				first,
				withExcusal,
				randomUUID(),
				...(await other.rows('assignment_types')).map((row) => row.id)
			])
		).toEqual(
			[
				{ id: first, assignTo: 'group' },
				{ id: withExcusal, assignTo: 'personnel' }
			].sort((a, b) => a.id.localeCompare(b.id))
		);
		expect(await catalog.listAssignmentTypeTargets([])).toEqual([]);
	});

	it('lets only a member who configures the Calendar write assignment types', async () => {
		const org = await calendarOrganization();
		const id = await org.seedAssignmentType({ assign_to: 'group' });

		for (const level of ['view', 'operate'] as const) {
			const catalog = await org.catalog(level);
			await expect(
				catalog.createAssignmentType({ name: 'Denied', shortName: 'DN', assignTo: 'group' })
			).rejects.toThrow(/row-level security/);
			expect(await catalog.updateAssignmentType(id, { name: 'Denied' })).toBeNull();
			expect(await catalog.deleteAssignmentType(id)).toBe(false);
		}
		expect(await org.rows('assignment_types')).toHaveLength(1);
	});

	it('patches only the submitted fields and finds nothing in another Organization', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const foreign = await other.seedAssignmentType();
		const { id } = await catalog.createAssignmentType({
			name: 'Detail',
			shortName: 'DT',
			assignTo: 'group',
			color: '#111111'
		});

		expect(await catalog.updateAssignmentType(id, { name: 'Working party' })).toMatchObject({
			name: 'Working party',
			shortName: 'DT',
			color: '#111111'
		});
		expect(await catalog.updateAssignmentType(foreign, { name: 'Edited' })).toBeNull();
		expect(await catalog.deleteAssignmentType(foreign)).toBe(false);
		expect(await catalog.deleteAssignmentType(id)).toBe(true);
		expect(await catalog.deleteAssignmentType(id)).toBe(false);
	});

	it('opens a DA 6 form when a type becomes a Person assignment and refuses to drop a type that still has one', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const { id } = await catalog.createAssignmentType({ name: 'Detail', shortName: 'DT', assignTo: 'group' });
		expect(await org.rows('roster_forms')).toEqual([]);

		expect(await catalog.updateAssignmentType(id, { assignTo: 'personnel' })).toMatchObject({ assignTo: 'personnel' });
		expect(await org.rows('roster_forms')).toMatchObject([
			{ assignment_type_id: id, ends_on: null, starts_on: today() }
		]);
		await expect(catalog.updateAssignmentType(id, { assignTo: 'group' })).rejects.toThrow(
			'Close the DA 6 form before the type becomes a Group assignment'
		);
		expect(await org.rows('assignment_types', id)).toMatchObject([{ assign_to: 'personnel' }]);
	});
});

describe('Special days in Postgres', () => {
	it('adds closure days in date order and skips days that are already special', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		await org.seedSpecialDay('2030-07-04', 'federal-holiday', 'Independence Day');

		const added = await catalog.addClosureDays('Range closure', ['2030-07-06', '2030-07-04', '2030-07-05']);
		expect(added.map(({ date, name, type }) => ({ date, name, type }))).toEqual([
			{ date: '2030-07-05', name: 'Range closure', type: 'org-closure' },
			{ date: '2030-07-06', name: 'Range closure', type: 'org-closure' }
		]);
		expect(await catalog.addClosureDays('Again', ['2030-07-05'])).toEqual([]);
		expect((await org.rows('special_days')).length).toBe(3);
	});

	it('refuses closure days it cannot save', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');

		await expectUnavailable(catalog.addClosureDays('Closed', []), 400, 'Invalid Calendar configuration');
		await expectUnavailable(
			catalog.addClosureDays('Closed', ['2030-08-01', '2030-08-01']),
			400,
			'Invalid Calendar configuration'
		);
		await expectUnavailable(catalog.addClosureDays('   ', ['2030-08-01']), 400, 'Invalid Calendar configuration');
		await expectUnavailable(
			catalog.addClosureDays(
				'Closed',
				Array.from({ length: 367 }, (_, day) => addDays('2030-01-01', day))
			),
			400,
			'Invalid Calendar configuration'
		);
		await expectUnavailable((await org.catalog('operate')).addClosureDays('Closed', ['2030-08-01']), 403, NO_CONFIGURE);
		expect(await org.rows('special_days')).toEqual([]);
	});

	it('lists special days inclusively by range, or all of them, for its own Organization', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const [early, start, end, late] = [
			await org.seedSpecialDay('2030-09-01'),
			await org.seedSpecialDay('2030-09-10'),
			await org.seedSpecialDay('2030-09-20'),
			await org.seedSpecialDay('2030-09-30')
		];
		await other.seedSpecialDay('2030-09-15');
		const catalog = await org.catalog('view');

		expect(
			(await catalog.listSpecialDays({ rangeStart: '2030-09-10', rangeEnd: '2030-09-20' })).map((day) => day.id)
		).toEqual([start, end]);
		expect((await catalog.listSpecialDays()).map((day) => day.id).sort()).toEqual([early, start, end, late].sort());
	});

	it('updates and deletes a day of its own Organization only, for a member who configures', async () => {
		const org = await calendarOrganization();
		const other = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedSpecialDay('2030-10-01', 'org-closure', 'Closed');
		const foreign = await other.seedSpecialDay('2030-10-01');

		expect(await catalog.updateSpecialDay(id, { name: 'Renamed' })).toMatchObject({
			date: '2030-10-01',
			name: 'Renamed'
		});
		expect(await catalog.updateSpecialDay(id, { date: '2030-10-02' })).toMatchObject({
			date: '2030-10-02',
			name: 'Renamed'
		});
		expect(await catalog.updateSpecialDay(foreign, { name: 'Edited' })).toBeNull();
		expect(await (await org.catalog('operate')).updateSpecialDay(id, { name: 'Denied' })).toBeNull();
		expect(await (await org.catalog('operate')).deleteSpecialDay(id)).toBe(false);
		expect(await catalog.deleteSpecialDay(foreign)).toBe(false);
		expect(await catalog.deleteSpecialDay(id)).toBe(true);
		expect(await catalog.deleteSpecialDay(id)).toBe(false);
	});

	it('resets federal holidays to the defaults and keeps the closures', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const closure = await org.seedSpecialDay('2030-11-12', 'org-closure', 'Unit closure');
		await org.seedSpecialDay('2030-11-11', 'federal-holiday', 'Old holiday');

		const reset = await catalog.resetFederalHolidays([
			{ date: '2030-12-25', name: 'Christmas Day' },
			{ date: '2030-11-28', name: 'Thanksgiving Day' }
		]);
		expect(reset.map(({ date, name, type }) => ({ date, name, type }))).toEqual([
			{ date: '2030-11-28', name: 'Thanksgiving Day', type: 'federal-holiday' },
			{ date: '2030-12-25', name: 'Christmas Day', type: 'federal-holiday' }
		]);
		expect((await catalog.listSpecialDays()).map((day) => day.id)).toContain(closure);
		expect((await org.rows('special_days')).filter((day) => day.type === 'federal-holiday')).toHaveLength(2);
		await expectUnavailable(catalog.resetFederalHolidays([]), 400, 'Invalid Calendar configuration');
		await expectUnavailable(
			(await org.catalog('operate')).resetFederalHolidays([{ date: '2030-12-25', name: 'Christmas Day' }]),
			403,
			NO_CONFIGURE
		);
	});
});

describe('Calendar lanes in Postgres', () => {
	it('shows the chosen assignment types in the chosen order and hides the rest', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const [a, b, c] = [
			await org.seedAssignmentType({ assign_to: 'group', sort_order: 0, show_on_calendar: true }),
			await org.seedAssignmentType({ assign_to: 'group', sort_order: 1 }),
			await org.seedAssignmentType({ assign_to: 'group', sort_order: 2, show_on_calendar: true })
		];

		await catalog.setCalendarLanes([c, b], [a, c]);
		const lanes = (await catalog.listAssignmentTypes()).filter((type) => type.showOnCalendar);
		expect(lanes.map((type) => [type.id, type.sortOrder])).toEqual([
			[c, 0],
			[b, 1]
		]);
		await catalog.setCalendarLanes([c, b], [a, c]);
		expect((await catalog.listAssignmentTypes()).filter((type) => type.showOnCalendar)).toHaveLength(2);
	});

	it('refuses lanes read before another change, an archived or unknown type and a member who cannot configure', async () => {
		const org = await calendarOrganization();
		const catalog = await org.catalog('configure');
		const shown = await org.seedAssignmentType({ assign_to: 'group', show_on_calendar: true });
		const hidden = await org.seedAssignmentType({ assign_to: 'group' });
		const archived = await org.seedAssignmentType({ assign_to: 'group', archived_at: new Date().toISOString() });

		await expectUnavailable(catalog.setCalendarLanes([hidden], []), 409, CALENDAR_CHANGE_NOT_SAVED_MESSAGE);
		await expectUnavailable(
			catalog.setCalendarLanes([archived], [shown]),
			404,
			'That assignment type is no longer available.'
		);
		await expectUnavailable(
			catalog.setCalendarLanes([randomUUID()], [shown]),
			404,
			'That assignment type is no longer available.'
		);
		await expectUnavailable(catalog.setCalendarLanes([hidden, hidden], [shown]), 400, 'Invalid Calendar configuration');
		await expectUnavailable((await org.catalog('operate')).setCalendarLanes([hidden], [shown]), 403, NO_CONFIGURE);
		expect((await catalog.listAssignmentTypes()).filter((type) => type.showOnCalendar).map((type) => type.id)).toEqual([
			shown
		]);
	});
});

describe('DA 6 roster forms in Postgres', () => {
	async function personnelRoster(org: Awaited<ReturnType<typeof calendarOrganization>>) {
		const catalog = await org.catalog('configure');
		const type = await catalog.createAssignmentType({ name: 'CQ', shortName: 'CQ', assignTo: 'personnel' });
		const form = (await org.rows('roster_forms')).find((row) => row.assignment_type_id === type.id)!;
		return { catalog, type, form };
	}

	it('reads the open form with its starting numbers and finds none for a Group assignment', async () => {
		const org = await calendarOrganization();
		const { catalog, type, form } = await personnelRoster(org);
		const group = await catalog.createAssignmentType({ name: 'Detail', shortName: 'DT', assignTo: 'group' });
		const person = await org.addPerson();
		await org.setStartingNumbers(type.id, form.id, [{ personnel_id: person, track: 'all', count: 3 }]);

		expect(await catalog.findOpenRosterForm(type.id)).toEqual({
			kind: 'open',
			id: form.id,
			startsOn: today(),
			rules: { pool: null, weekendMode: 'same' },
			startingNumbers: [{ personId: person, track: 'all', count: 3, origin: 'typed' }]
		});
		expect(await catalog.findOpenRosterForm(group.id)).toBeNull();
		expect(await catalog.findOpenRosterForm(randomUUID())).toBeNull();
	});

	it('starts the open form on the first Person assignment when that is earlier', async () => {
		const org = await calendarOrganization();
		const { catalog, type, form } = await personnelRoster(org);
		await org.seedAssignment(type.id, '2020-03-01', await org.addPerson());
		await org.seedAssignment(type.id, '2020-04-01', await org.addPerson());

		expect(await catalog.findOpenRosterForm(type.id)).toMatchObject({ id: form.id, startsOn: '2020-03-01' });
		expect(await org.rows('roster_forms', form.id)).toMatchObject([{ starts_on: today() }]);
	});

	it('refuses to change a form or its rules outside a close', async () => {
		const org = await calendarOrganization();
		const { form, type } = await personnelRoster(org);

		await expect(
			db.service
				.from('roster_forms')
				.update({ starts_on: '2020-01-01' })
				.eq('id', form.id)
				.then(({ error }) => {
					throw new Error(error?.message ?? 'changed');
				})
		).rejects.toThrow('DA 6 forms change only when a form closes');
		await expect(
			db.service
				.from('assignment_types')
				.update({ roster_weekend_mode: 'none' })
				.eq('id', type.id)
				.then(({ error }) => {
					throw new Error(error?.message ?? 'changed');
				})
		).rejects.toThrow('Roster rules change only when the DA 6 form closes');
	});

	it('saves excusals: rewrites a reason, ends an earlier one, adds one today and drops one added today', async () => {
		const org = await calendarOrganization();
		const { catalog, type } = await personnelRoster(org);
		const [kept, ended, addedToday] = [await org.addPerson(), await org.addPerson(), await org.addPerson()];
		const yesterday = addDays(today(), -1);
		await must(
			db.service.from('roster_excusals').insert(
				[kept, ended].map((personnel_id) => ({
					organization_id: org.orgId,
					assignment_type_id: type.id,
					personnel_id,
					reason: 'Profile',
					starts_on: '2020-01-01'
				}))
			)
		);
		const byPerson = async () =>
			Object.fromEntries((await org.rows('roster_excusals')).map((row) => [row.personnel_id, row]));

		await catalog.setRosterExcusals(type.id, today(), [
			{ personId: kept, reason: ' Schooling ' },
			{ personId: addedToday, reason: 'Leave' }
		]);
		expect(await byPerson()).toMatchObject({
			[kept]: { reason: 'Schooling', starts_on: '2020-01-01', ends_on: null },
			[ended]: { starts_on: '2020-01-01', ends_on: yesterday },
			[addedToday]: { reason: 'Leave', starts_on: today(), ends_on: null }
		});

		await catalog.setRosterExcusals(type.id, today(), [{ personId: kept, reason: 'Schooling' }]);
		const saved = await byPerson();
		expect(saved[addedToday]).toBeUndefined();
		expect(saved[kept]).toMatchObject({ ends_on: null });
	});

	it('lists excusals and pool spans that touch a span, open ones included', async () => {
		const org = await calendarOrganization();
		const { catalog, type } = await personnelRoster(org);
		const [open, ended, outside] = [await org.addPerson(), await org.addPerson(), await org.addPerson()];
		await must(
			db.service.from('roster_excusals').insert([
				{
					organization_id: org.orgId,
					assignment_type_id: type.id,
					personnel_id: open,
					reason: 'Open',
					starts_on: '2030-01-01'
				},
				{
					organization_id: org.orgId,
					assignment_type_id: type.id,
					personnel_id: ended,
					reason: 'Ended',
					starts_on: '2029-12-01',
					ends_on: '2030-02-10'
				},
				{
					organization_id: org.orgId,
					assignment_type_id: type.id,
					personnel_id: outside,
					reason: 'Later',
					starts_on: '2030-03-01'
				}
			])
		);
		const span = { from: '2030-02-10', through: '2030-02-20' };

		expect(await catalog.listRosterExcusals(type.id, span)).toEqual([
			{ personId: ended, reason: 'Ended', from: '2029-12-01', through: '2030-02-10' },
			{ personId: open, reason: 'Open', from: '2030-01-01', through: null }
		]);
		expect(await catalog.listRosterExcusalSpans(span)).toEqual([
			{ assignmentTypeId: type.id, personId: ended, from: '2029-12-01', through: '2030-02-10' },
			{ assignmentTypeId: type.id, personId: open, from: '2030-01-01', through: null }
		]);
		expect(await catalog.listRosterPoolSpans({ from: '2000-01-01', through: '2000-01-02' })).toEqual([]);
		expect(await catalog.listRosterPoolSpans({ from: today(), through: today() })).toEqual([
			{ assignmentTypeId: type.id, from: today(), through: null, pool: null }
		]);
	});

	it('refuses excusals for a device date that is off, an unknown Person, a blank reason or a Group assignment', async () => {
		const org = await calendarOrganization();
		const { catalog, type } = await personnelRoster(org);
		const person = await org.addPerson();
		const group = await catalog.createAssignmentType({ name: 'Detail', shortName: 'DT', assignTo: 'group' });
		const other = await calendarOrganization();

		await expectUnavailable(catalog.setRosterExcusals(type.id, addDays(today(), 3), []), 400, DEVICE_DATE_MESSAGE);
		await expectUnavailable(
			catalog.setRosterExcusals(type.id, today(), [{ personId: await other.addPerson(), reason: 'Away' }]),
			404,
			'That assignment type is no longer available.'
		);
		await expectUnavailable(
			catalog.setRosterExcusals(type.id, today(), [{ personId: person, reason: '  ' }]),
			400,
			'Invalid Calendar configuration'
		);
		await expectUnavailable(
			catalog.setRosterExcusals(type.id, today(), [{ personId: person, reason: 'x'.repeat(121) }]),
			400,
			'Invalid Calendar configuration'
		);
		await expectUnavailable(
			catalog.setRosterExcusals(group.id, today(), [{ personId: person, reason: 'Away' }]),
			404,
			'That assignment type is no longer available.'
		);
		await expectUnavailable((await org.catalog('operate')).setRosterExcusals(type.id, today(), []), 403, NO_CONFIGURE);
		expect(await org.rows('roster_excusals')).toEqual([]);
	});

	it('closes a form that has started: records it, opens the next day with the carried numbers and new rules', async () => {
		const org = await calendarOrganization();
		const { catalog, type, form } = await personnelRoster(org);
		const person = await org.addPerson();
		const rules: PoolRules = { rank: null, mos: ['68W'], role: [], groupIds: [] };

		const nextId = await catalog.closeRosterForm({
			assignmentTypeId: type.id,
			formId: form.id,
			today: today(),
			poolRules: rules,
			weekendMode: 'none',
			record: { segments: [] },
			carry: [{ personId: person, track: 'all', count: 4 }]
		});

		expect(nextId).not.toBe(form.id);
		expect((await org.rows('roster_forms', form.id))[0]).toMatchObject({ ends_on: today(), record: { segments: [] } });
		expect(await catalog.findOpenRosterForm(type.id)).toEqual({
			kind: 'open',
			id: nextId,
			startsOn: addDays(today(), 1),
			rules: { pool: rules, weekendMode: 'none' },
			startingNumbers: [{ personId: person, track: 'all', count: 4, origin: 'carried' }]
		});
		expect(await org.rows('assignment_types', type.id)).toMatchObject([
			{ roster_pool_rules: rules, roster_weekend_mode: 'none' }
		]);
		expect(await catalog.hasClosedRosterForm(type.id)).toBe(true);
		expect(await catalog.listClosedRosterForms(type.id, today().slice(0, 7))).toEqual([
			{ id: form.id, startsOn: today(), endsOn: today(), readable: true, segment: null }
		]);
		expect(await catalog.listClosedRosterForms(type.id, '2000-01')).toEqual([]);
	});

	it('changes the rules of a form that has not started in place, and drops its typed numbers', async () => {
		const org = await calendarOrganization();
		const { catalog, type, form } = await personnelRoster(org);
		const person = await org.addPerson();
		await org.setStartingNumbers(type.id, form.id, [{ personnel_id: person, track: 'all', count: 2 }]);

		const next = await catalog.closeRosterForm({
			assignmentTypeId: type.id,
			formId: form.id,
			today: addDays(today(), -1),
			poolRules: null,
			weekendMode: 'separate',
			record: null,
			carry: []
		});

		expect(next).toBe(form.id);
		expect(await catalog.findOpenRosterForm(type.id)).toMatchObject({
			id: form.id,
			rules: { pool: null, weekendMode: 'separate' },
			startingNumbers: []
		});
		expect(await catalog.hasClosedRosterForm(type.id)).toBe(false);
	});

	it('ends a form and turns the type into a Group assignment, deleting a form that never started', async () => {
		const org = await calendarOrganization();
		const { catalog, type, form } = await personnelRoster(org);
		const started = await personnelRoster(org);

		await catalog.endRosterForm({
			assignmentTypeId: type.id,
			formId: form.id,
			today: addDays(today(), -1),
			record: null
		});
		expect(await org.rows('roster_forms', form.id)).toEqual([]);
		expect(await org.rows('assignment_types', type.id)).toMatchObject([{ assign_to: 'group' }]);

		await catalog.endRosterForm({
			assignmentTypeId: started.type.id,
			formId: started.form.id,
			today: today(),
			record: { segments: [] }
		});
		expect(await org.rows('roster_forms', started.form.id)).toMatchObject([{ ends_on: today() }]);
		expect(await org.rows('assignment_types', started.type.id)).toMatchObject([{ assign_to: 'group' }]);
		expect(await catalog.findOpenRosterForm(started.type.id)).toBeNull();
	});

	it('refuses a close that names a stale form, a wrong record, a device date that is off or a member who cannot configure', async () => {
		const org = await calendarOrganization();
		const { catalog, type, form } = await personnelRoster(org);
		const close = (over: Partial<Parameters<typeof catalog.closeRosterForm>[0]> = {}) =>
			catalog.closeRosterForm({
				assignmentTypeId: type.id,
				formId: form.id,
				today: today(),
				poolRules: null,
				weekendMode: 'same',
				record: { segments: [] },
				carry: [],
				...over
			});

		await expectUnavailable(close({ formId: randomUUID() }), 409, CALENDAR_CHANGE_NOT_SAVED_MESSAGE);
		await expectUnavailable(close({ record: null }), 400, 'Invalid Calendar configuration');
		await expectUnavailable(close({ today: addDays(today(), 3) }), 400, DEVICE_DATE_MESSAGE);
		await expectUnavailable(
			close({ assignmentTypeId: randomUUID() }),
			404,
			'That assignment type is no longer available.'
		);
		await expectUnavailable(
			(await org.catalog('operate')).closeRosterForm({
				assignmentTypeId: type.id,
				formId: form.id,
				today: today(),
				poolRules: null,
				weekendMode: 'same',
				record: { segments: [] },
				carry: []
			}),
			403,
			NO_CONFIGURE
		);
		expect(await catalog.findOpenRosterForm(type.id)).toMatchObject({ id: form.id });
	});

	it('lists the swaps that touch a span on either day, earliest first', async () => {
		const org = await calendarOrganization();
		const { catalog, type } = await personnelRoster(org);
		const [one, two] = [await org.addPerson(), await org.addPerson()];
		const inside = await org.seedSwap(type.id, '2030-04-10', '2030-04-12', [one, two]);
		const secondDayOnly = await org.seedSwap(type.id, '2030-03-30', '2030-04-05', [one, two]);
		await org.seedSwap(type.id, '2030-05-10', '2030-05-12', [one, two]);
		const other = await org.seedAssignmentType();
		await org.seedSwap(other, '2030-04-10', '2030-04-12', [one, two]);

		expect(await catalog.listRosterSwaps(type.id, { from: '2030-04-01', through: '2030-04-30' })).toEqual([
			{
				id: secondDayOnly,
				days: [
					{ date: '2030-03-30', heldBy: one },
					{ date: '2030-04-05', heldBy: two }
				]
			},
			{
				id: inside,
				days: [
					{ date: '2030-04-10', heldBy: one },
					{ date: '2030-04-12', heldBy: two }
				]
			}
		]);
	});
});
