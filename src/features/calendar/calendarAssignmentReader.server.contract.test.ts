import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseCalendarAssignmentReader } from './calendarAssignmentReader.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function calendarOrganization() {
	const orgId = await db.createOrganization();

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

	async function addAssignmentType(assignTo: 'personnel' | 'group' = 'personnel') {
		const { id } = await must(
			db.service
				.from('assignment_types')
				.insert({ organization_id: orgId, name: `Duty ${randomUUID()}`, short_name: 'DT', assign_to: assignTo })
				.select('id')
				.single()
		);
		return id;
	}

	async function seed(assignmentTypeId: string, date: string, assigneeId: string) {
		const { id } = await must(
			db.service
				.from('daily_assignments')
				.insert({ organization_id: orgId, assignment_type_id: assignmentTypeId, date, assignee_id: assigneeId })
				.select('id')
				.single()
		);
		return id;
	}

	return {
		orgId,
		addGroup,
		addPerson,
		addAssignmentType,
		seed,
		async reader(level: CapabilityLevel = 'view', groupIds?: string[]) {
			return createSupabaseCalendarAssignmentReader(
				await db.signInMember(orgId, { lane: 'calendar', level, groupIds }),
				orgId
			);
		}
	};
}

describe('Assignment reads in Postgres', () => {
	it('lists the assignments of an inclusive date range, in id order, for this Organization only', async () => {
		const org = await calendarOrganization();
		const stranger = await calendarOrganization();
		const type = await org.addAssignmentType();
		const person = await org.addPerson();
		const ids = [
			await org.seed(type, '2030-03-01', person),
			await org.seed(type, '2030-03-05', person),
			await org.seed(type, '2030-03-09', person)
		];
		await org.seed(type, '2030-02-28', person);
		await org.seed(type, '2030-03-10', person);
		await stranger.seed(await stranger.addAssignmentType(), '2030-03-05', await stranger.addPerson());

		const listed = await (await org.reader()).listRange({ rangeStart: '2030-03-01', rangeEnd: '2030-03-09' });

		expect(listed.map(({ id }) => id)).toEqual([...ids].sort());
		expect(listed.find(({ id }) => id === ids[1])).toMatchObject({
			date: '2030-03-05',
			assignmentTypeId: type,
			assigneeId: person,
			organization_id: org.orgId
		});
	});

	it('narrows a range to the named assignees, and to nothing for an empty list', async () => {
		const org = await calendarOrganization();
		const type = await org.addAssignmentType();
		const [wanted, other] = [await org.addPerson(), await org.addPerson()];
		const wantedId = await org.seed(type, '2030-03-01', wanted);
		await org.seed(type, '2030-03-02', other);
		const reader = await org.reader();
		const range = { rangeStart: '2030-03-01', rangeEnd: '2030-03-31' };

		expect((await reader.listRange({ ...range, assigneeIds: [wanted] })).map(({ id }) => id)).toEqual([wantedId]);
		expect(await reader.listRange({ ...range, assigneeIds: [] })).toEqual([]);
	});

	it('reads past the first page of rows', async () => {
		const org = await calendarOrganization();
		const type = await org.addAssignmentType();
		const person = await org.addPerson();
		await must(
			db.service.from('daily_assignments').insert(
				Array.from({ length: 1005 }, (_, index) => ({
					organization_id: org.orgId,
					assignment_type_id: type,
					date: new Date(Date.UTC(2031, 0, 1 + index)).toISOString().slice(0, 10),
					assignee_id: person
				}))
			)
		);

		const listed = await (await org.reader()).listRange({ rangeStart: '2031-01-01', rangeEnd: '2034-12-31' });

		expect(listed).toHaveLength(1005);
		expect(new Set(listed.map(({ id }) => id)).size).toBe(1005);
	});

	it('lists what each assignment type holds on a day, optionally for one type', async () => {
		const org = await calendarOrganization();
		const [duty, detail] = [await org.addAssignmentType(), await org.addAssignmentType('group')];
		const [person, group] = [await org.addPerson(), await org.addGroup()];
		await org.seed(duty, '2030-03-01', person);
		await org.seed(detail, '2030-03-01', group);
		await org.seed(duty, '2030-03-02', person);
		const reader = await org.reader();

		expect(await reader.listDayReferences('2030-03-01')).toEqual(
			expect.arrayContaining([
				{ assignmentTypeId: duty, assigneeId: person },
				{ assignmentTypeId: detail, assigneeId: group }
			])
		);
		expect(await reader.listDayReferences('2030-03-01')).toHaveLength(2);
		expect(await reader.listDayReferences('2030-03-01', detail)).toEqual([
			{ assignmentTypeId: detail, assigneeId: group }
		]);
		expect(await reader.listDayReferences('2030-03-03')).toEqual([]);
	});

	it('finds the assignments in exactly the date and type pairs asked for', async () => {
		const org = await calendarOrganization();
		const [first, second] = [await org.addAssignmentType(), await org.addAssignmentType()];
		const person = await org.addPerson();
		await org.seed(first, '2030-03-01', person);
		await org.seed(second, '2030-03-02', person);
		// These match one half of a pair each but not the pair.
		await org.seed(first, '2030-03-02', person);
		await org.seed(second, '2030-03-01', person);
		const reader = await org.reader();

		const found = await reader.listSlotReferences([
			{ date: '2030-03-01', assignmentTypeId: first },
			{ date: '2030-03-02', assignmentTypeId: second },
			{ date: '2030-03-02', assignmentTypeId: second }
		]);

		expect(found).toHaveLength(2);
		expect(found).toEqual(
			expect.arrayContaining([
				{ date: '2030-03-01', assignmentTypeId: first, assigneeId: person },
				{ date: '2030-03-02', assignmentTypeId: second, assigneeId: person }
			])
		);
		expect(await reader.listSlotReferences([])).toEqual([]);
	});

	it('finds slots in more pairs than one query holds', async () => {
		const org = await calendarOrganization();
		const type = await org.addAssignmentType();
		const person = await org.addPerson();
		const dates = Array.from({ length: 130 }, (_, index) =>
			new Date(Date.UTC(2032, 0, 1 + index)).toISOString().slice(0, 10)
		);
		await must(
			db.service.from('daily_assignments').insert(
				dates.map((date) => ({
					organization_id: org.orgId,
					assignment_type_id: type,
					date,
					assignee_id: person
				}))
			)
		);

		const found = await (
			await org.reader()
		).listSlotReferences(dates.map((date) => ({ date, assignmentTypeId: type })));

		expect(found.map(({ date }) => date).sort()).toEqual(dates);
	});
});

describe('Roster detail days in Postgres', () => {
	it('lists the Person-held days of a personnel duty in a span with their source, by date', async () => {
		const org = await calendarOrganization();
		const type = await org.addAssignmentType();
		const [first, second] = [await org.addPerson(), await org.addPerson()];
		await org.seed(type, '2030-03-03', second);
		await org.seed(type, '2030-03-20', first);
		await org.seed(await org.addAssignmentType(), '2030-03-02', first);
		const writer = await db.signInMember(org.orgId, { lane: 'calendar', level: 'operate' });
		await must(
			db.service.rpc('write_roster_assignment_slots', {
				p_actor: (await writer.auth.getSession()).data.session!.user.id,
				p_organization_id: org.orgId,
				p_slots: [{ date: '2030-03-01', assignment_type_id: type, assignee_id: first, was: null, source: 'roster' }]
			})
		);

		const days = await (await org.reader()).listRosterDetailDays(type, { from: '2030-03-01', through: '2030-03-10' });

		expect(days).toEqual([
			{ date: '2030-03-01', assigneeId: first, source: 'roster' },
			{ date: '2030-03-03', assigneeId: second, source: 'manual' }
		]);
	});

	it('lists nothing for a group assignment', async () => {
		const org = await calendarOrganization();
		const [duty, detail] = [await org.addAssignmentType(), await org.addAssignmentType('group')];
		const [person, group] = [await org.addPerson(), await org.addGroup()];
		await org.seed(detail, '2030-03-01', group);
		await org.seed(duty, '2030-03-03', person);
		const reader = await org.reader();
		const span = { from: '2030-03-01', through: '2030-03-10' };

		expect(await reader.listRosterDetailDays(duty, span)).toEqual([
			{ date: '2030-03-03', assigneeId: person, source: 'manual' }
		]);
		expect(await reader.listRosterDetailDays(detail, span)).toEqual([]);
	});

	it('shows a Group-scoped member only the days of the people in their Groups', async () => {
		const org = await calendarOrganization();
		const [mine, theirs] = [await org.addGroup(), await org.addGroup()];
		const type = await org.addAssignmentType();
		const [inScope, outOfScope] = [await org.addPerson(mine), await org.addPerson(theirs)];
		await org.seed(type, '2030-03-01', inScope);
		await org.seed(type, '2030-03-02', outOfScope);

		const days = await (
			await org.reader('view', [mine])
		).listRosterDetailDays(type, {
			from: '2030-03-01',
			through: '2030-03-10'
		});

		expect(days).toEqual([{ date: '2030-03-01', assigneeId: inScope, source: 'manual' }]);
	});

	it('refuses a member without Calendar access', async () => {
		const org = await calendarOrganization();
		const type = await org.addAssignmentType();

		await expect(
			(await org.reader('none')).listRosterDetailDays(type, { from: '2030-03-01', through: '2030-03-10' })
		).rejects.toThrow('Calendar access is not allowed');
	});
});
