import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { addDays } from '$lib/utils/dayNumber';
import {
	ROSTER_CHANGED,
	STARTING_NUMBERS_LOCKED,
	createSupabaseCalendarAssignmentReplacementPort
} from './dailyAssignmentPersistence.server';
import { DEVICE_DATE_MESSAGE } from './calendarCatalogPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const SLOT_UNAVAILABLE = 'This assignment slot is unavailable. Refresh the Calendar and try again.';
const NO_SCOPE = 'You do not have access to that Calendar scope';
const NO_CONFIGURE = 'You do not have access to configure the Calendar';
// Fixed once per file so a run that crosses UTC midnight keeps one date throughout; the database accepts a device date one day off.
const TODAY = new Date().toISOString().slice(0, 10);
const today = () => TODAY;
const day = (offset: number) => addDays(today(), offset);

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

	async function actorId(level: CapabilityLevel) {
		const { data } = await (await memberAt(level)).auth.getSession();
		return data.session!.user.id;
	}

	return {
		orgId,
		addGroup,
		addPerson,
		addAssignmentType,
		async port(level: CapabilityLevel, groupIds?: string[]) {
			const client = await memberAt(level, groupIds);
			const { data } = await client.auth.getSession();
			return createSupabaseCalendarAssignmentReplacementPort(client, {
				admin: () => db.service,
				actorId: data.session!.user.id
			});
		},
		async stored(assignmentTypeId?: string) {
			const query = db.service.from('daily_assignments').select('*').eq('organization_id', orgId).order('date');
			return must(assignmentTypeId ? query.eq('assignment_type_id', assignmentTypeId) : query);
		},
		async seedAssignment(
			assignmentTypeId: string,
			date: string,
			assigneeId: string,
			source: 'manual' | 'roster' = 'manual'
		) {
			const { id } = await must(
				db.service
					.from('daily_assignments')
					.insert({ organization_id: orgId, assignment_type_id: assignmentTypeId, date, assignee_id: assigneeId })
					.select('id')
					.single()
			);
			if (source === 'roster') {
				// The source stamp trigger only honours roster rows written through the roster write path.
				await must(
					db.service.rpc('write_roster_assignment_slots', {
						p_actor: await actorId('operate'),
						p_organization_id: orgId,
						p_slots: [
							{ date, assignment_type_id: assignmentTypeId, assignee_id: assigneeId, was: assigneeId, source: 'roster' }
						]
					})
				);
			}
			return id;
		}
	};
}

type Org = Awaited<ReturnType<typeof calendarOrganization>>;

async function expectUnavailable(attempt: Promise<unknown>, status: number, message: string) {
	await expect(attempt).rejects.toMatchObject({ status, message });
}

describe('Daily assignment replacement in Postgres', () => {
	it('saves each slot as a manual assignment and returns them by date, then assignment type', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const [first, second] = [await org.addAssignmentType(), await org.addAssignmentType()];
		const [person, other] = [await org.addPerson(), await org.addPerson()];
		const [low, high] = [first, second].sort();

		const saved = await port.replace(
			org.orgId,
			[],
			[
				{ date: day(3), assignmentTypeId: low, assigneeId: other },
				{ date: day(2), assignmentTypeId: high, assigneeId: person },
				{ date: day(2), assignmentTypeId: low, assigneeId: person }
			]
		);

		expect(saved).toMatchObject([
			{ date: day(2), assignmentTypeId: low, assigneeId: person, organization_id: org.orgId },
			{ date: day(2), assignmentTypeId: high, assigneeId: person },
			{ date: day(3), assignmentTypeId: low, assigneeId: other }
		]);
		expect((await org.stored()).map((row) => row.source)).toEqual(['manual', 'manual', 'manual']);
	});

	it('keeps the stored row when a slot changes assignee and returns manual for a changed roster slot', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		const [kept, changed, replacement] = [await org.addPerson(), await org.addPerson(), await org.addPerson()];
		const untouchedId = await org.seedAssignment(type, day(2), kept, 'roster');
		const changedId = await org.seedAssignment(type, day(3), changed, 'roster');

		const saved = await port.replace(
			org.orgId,
			[],
			[
				{ date: day(2), assignmentTypeId: type, assigneeId: kept },
				{ date: day(3), assignmentTypeId: type, assigneeId: replacement }
			]
		);

		expect(saved.map(({ id, assigneeId }) => ({ id, assigneeId }))).toEqual([
			{ id: untouchedId, assigneeId: kept },
			{ id: changedId, assigneeId: replacement }
		]);
		expect((await org.stored()).map(({ id, source }) => ({ id, source }))).toEqual([
			{ id: untouchedId, source: 'roster' },
			{ id: changedId, source: 'manual' }
		]);
	});

	it('clears a slot saved with a blank assignee and returns only the slots that remain', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		const [cleared, kept] = [await org.addPerson(), await org.addPerson()];
		await org.seedAssignment(type, day(2), cleared);
		const keptId = await org.seedAssignment(type, day(3), kept);

		const saved = await port.replace(
			org.orgId,
			[],
			[
				{ date: day(2), assignmentTypeId: type, assigneeId: '  ' },
				{ date: day(3), assignmentTypeId: type, assigneeId: kept }
			]
		);

		expect(saved.map(({ id }) => id)).toEqual([keptId]);
		expect((await org.stored()).map(({ id }) => id)).toEqual([keptId]);
	});

	it('clears the other slots of a replaced day and leaves the rest of the Calendar alone', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const [type, otherType] = [await org.addAssignmentType(), await org.addAssignmentType()];
		const [person, dropped] = [await org.addPerson(), await org.addPerson()];
		await org.seedAssignment(otherType, day(2), dropped);
		await org.seedAssignment(type, day(2), dropped);
		const elsewhere = await org.seedAssignment(type, day(4), dropped);

		const saved = await port.replace(
			org.orgId,
			[day(2)],
			[{ date: day(2), assignmentTypeId: type, assigneeId: person }]
		);

		expect(saved).toMatchObject([{ date: day(2), assignmentTypeId: type, assigneeId: person }]);
		expect((await org.stored()).map(({ date, assignee_id }) => ({ date, assignee_id }))).toEqual([
			{ date: day(2), assignee_id: person },
			{ date: day(4), assignee_id: dropped }
		]);
		expect((await org.stored()).at(-1)!.id).toBe(elsewhere);
	});

	it('clears a replaced day when no slot is saved for it', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		await org.seedAssignment(type, day(2), await org.addPerson());

		expect(await port.replace(org.orgId, [day(2)], [])).toEqual([]);
		expect(await org.stored()).toEqual([]);
	});

	it('takes a Person for a personnel assignment and a Group for a group assignment, nothing else', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const [duty, detail] = [await org.addAssignmentType('personnel'), await org.addAssignmentType('group')];
		const [group, person] = [await org.addGroup(), await org.addPerson()];

		await port.replace(
			org.orgId,
			[],
			[
				{ date: day(2), assignmentTypeId: duty, assigneeId: person },
				{ date: day(2), assignmentTypeId: detail, assigneeId: group }
			]
		);
		expect(await org.stored()).toHaveLength(2);

		for (const bad of [
			{ date: day(3), assignmentTypeId: duty, assigneeId: group },
			{ date: day(3), assignmentTypeId: detail, assigneeId: person },
			{ date: day(3), assignmentTypeId: duty, assigneeId: randomUUID() },
			{ date: day(3), assignmentTypeId: randomUUID(), assigneeId: person }
		]) {
			await expectUnavailable(port.replace(org.orgId, [], [bad]), 403, NO_SCOPE);
		}
		expect(await org.stored()).toHaveLength(2);
	});

	it('refuses a Person of another Organization', async () => {
		const org = await calendarOrganization();
		const stranger = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();

		await expectUnavailable(
			port.replace(org.orgId, [], [{ date: day(2), assignmentTypeId: type, assigneeId: await stranger.addPerson() }]),
			403,
			NO_SCOPE
		);
		expect(await org.stored()).toEqual([]);
	});

	it('refuses a member who can only view the Calendar', async () => {
		const org = await calendarOrganization();
		const port = await org.port('view');
		const type = await org.addAssignmentType();

		await expectUnavailable(
			port.replace(org.orgId, [], [{ date: day(2), assignmentTypeId: type, assigneeId: await org.addPerson() }]),
			403,
			NO_SCOPE
		);
	});

	it('limits a Group-scoped member to the people of their Groups', async () => {
		const org = await calendarOrganization();
		const [mine, theirs] = [await org.addGroup(), await org.addGroup()];
		const port = await org.port('operate', [mine]);
		const type = await org.addAssignmentType();
		const [inScope, outOfScope] = [await org.addPerson(mine), await org.addPerson(theirs)];

		const saved = await port.replace(org.orgId, [], [{ date: day(2), assignmentTypeId: type, assigneeId: inScope }]);
		expect(saved).toMatchObject([{ assigneeId: inScope }]);

		await expectUnavailable(
			port.replace(org.orgId, [], [{ date: day(3), assignmentTypeId: type, assigneeId: outOfScope }]),
			403,
			NO_SCOPE
		);
		expect(await org.stored()).toHaveLength(1);
	});

	it('will not overwrite or clear an assignment the member could not have made', async () => {
		const org = await calendarOrganization();
		const [mine, theirs] = [await org.addGroup(), await org.addGroup()];
		const port = await org.port('operate', [mine]);
		const type = await org.addAssignmentType();
		const [inScope, outOfScope] = [await org.addPerson(mine), await org.addPerson(theirs)];
		await org.seedAssignment(type, day(2), outOfScope);

		await expectUnavailable(
			port.replace(org.orgId, [], [{ date: day(2), assignmentTypeId: type, assigneeId: inScope }]),
			409,
			SLOT_UNAVAILABLE
		);
		await expectUnavailable(port.replace(org.orgId, [day(2)], []), 409, SLOT_UNAVAILABLE);
		expect(await org.stored()).toMatchObject([{ assignee_id: outOfScope }]);
	});

	it('rejects a duplicate slot, an empty request and a malformed slot', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		const [first, second] = [await org.addPerson(), await org.addPerson()];

		await expect(
			port.replace(
				org.orgId,
				[],
				[
					{ date: day(2), assignmentTypeId: type, assigneeId: first },
					{ date: day(2), assignmentTypeId: type, assigneeId: second }
				]
			)
		).rejects.toThrow('Duplicate Calendar assignment slot');
		await expect(port.replace(org.orgId, [], [])).rejects.toThrow('Invalid Calendar assignment replacement');
		await expect(port.replace(org.orgId, [day(2), day(2)], [])).rejects.toThrow(
			'Invalid Calendar assignment replacement'
		);
		await expect(
			port.replace(org.orgId, [], [{ date: '2030-02-31', assignmentTypeId: type, assigneeId: first }])
		).rejects.toThrow();
		expect(await org.stored()).toEqual([]);
	});

	it('writes none of the batch when one slot is refused', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		const person = await org.addPerson();

		await expectUnavailable(
			port.replace(
				org.orgId,
				[],
				[
					{ date: day(2), assignmentTypeId: type, assigneeId: person },
					{ date: day(3), assignmentTypeId: type, assigneeId: randomUUID() }
				]
			),
			403,
			NO_SCOPE
		);
		expect(await org.stored()).toEqual([]);
	});
});

describe('Roster writes in Postgres', () => {
	it('stamps roster slots as roster and manual slots as manual', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		const [first, second] = [await org.addPerson(), await org.addPerson()];

		const saved = await port.writeRoster(org.orgId, [
			{ date: day(2), assignmentTypeId: type, assigneeId: first, was: null, source: 'roster' },
			{ date: day(3), assignmentTypeId: type, assigneeId: second, was: null, source: 'manual' }
		]);

		expect(saved).toMatchObject([
			{ date: day(2), assigneeId: first },
			{ date: day(3), assigneeId: second }
		]);
		expect((await org.stored()).map(({ date, source }) => ({ date, source }))).toEqual([
			{ date: day(2), source: 'roster' },
			{ date: day(3), source: 'manual' }
		]);
	});

	it('rewrites a slot in place when it is still held by the person the writer saw', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		const [was, next] = [await org.addPerson(), await org.addPerson()];
		const id = await org.seedAssignment(type, day(2), was);

		const saved = await port.writeRoster(org.orgId, [
			{ date: day(2), assignmentTypeId: type, assigneeId: next, was, source: 'roster' }
		]);

		expect(saved).toMatchObject([{ id, assigneeId: next }]);
		expect(await org.stored()).toMatchObject([{ id, assignee_id: next, source: 'roster' }]);
	});

	it('refuses a write when the slot no longer holds what the writer saw, and writes none of the batch', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();
		const [held, stranger, next] = [await org.addPerson(), await org.addPerson(), await org.addPerson()];
		await org.seedAssignment(type, day(2), held);

		await expectUnavailable(
			port.writeRoster(org.orgId, [
				{ date: day(3), assignmentTypeId: type, assigneeId: next, was: null, source: 'roster' },
				{ date: day(2), assignmentTypeId: type, assigneeId: next, was: stranger, source: 'roster' }
			]),
			409,
			SLOT_UNAVAILABLE
		);
		await expectUnavailable(
			port.writeRoster(org.orgId, [
				{ date: day(2), assignmentTypeId: type, assigneeId: next, was: null, source: 'roster' }
			]),
			409,
			SLOT_UNAVAILABLE
		);
		await expectUnavailable(
			port.writeRoster(org.orgId, [
				{ date: day(5), assignmentTypeId: type, assigneeId: next, was: held, source: 'roster' }
			]),
			409,
			SLOT_UNAVAILABLE
		);
		expect(await org.stored()).toMatchObject([{ date: day(2), assignee_id: held }]);
	});

	it('refuses a blank assignee and an empty write', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const type = await org.addAssignmentType();

		await expect(
			port.writeRoster(org.orgId, [
				{ date: day(2), assignmentTypeId: type, assigneeId: ' ', was: null, source: 'roster' }
			])
		).rejects.toThrow('Invalid roster write');
		await expect(port.writeRoster(org.orgId, [])).rejects.toThrow('Invalid roster write');
	});

	it('checks the signed-in actor, not the service role that carries the write', async () => {
		const org = await calendarOrganization();
		const port = await org.port('view');
		const type = await org.addAssignmentType();

		await expectUnavailable(
			port.writeRoster(org.orgId, [
				{ date: day(2), assignmentTypeId: type, assigneeId: await org.addPerson(), was: null, source: 'roster' }
			]),
			403,
			NO_SCOPE
		);
		expect(await org.stored()).toEqual([]);
	});
});

describe('DA 6 starting numbers in Postgres', () => {
	async function startedRoster(org: Org) {
		const type = await org.addAssignmentType();
		const forms = await must(
			db.service.from('roster_forms').select('id').eq('organization_id', org.orgId).eq('assignment_type_id', type)
		);
		return { type, formId: forms[0].id };
	}

	const numbers = (...personIds: string[]) =>
		personIds.map((personId) => ({ personId, track: 'all' as const, count: 2 }));

	it('replaces the starting numbers and returns the repicked days written as roster', async () => {
		const org = await calendarOrganization();
		const port = await org.port('configure');
		const { type, formId } = await startedRoster(org);
		const [was, next, counted] = [await org.addPerson(), await org.addPerson(), await org.addPerson()];
		const id = await org.seedAssignment(type, day(2), was, 'roster');

		const saved = await port.setRosterStartingNumbers(org.orgId, {
			assignmentTypeId: type,
			formId,
			today: today(),
			numbers: numbers(counted),
			repicks: [{ date: day(2), assigneeId: next, was }]
		});

		expect(saved).toMatchObject([{ id, date: day(2), assigneeId: next }]);
		expect(await org.stored()).toMatchObject([{ id, assignee_id: next, source: 'roster' }]);
		expect(
			await must(
				db.service.from('roster_starting_numbers').select('personnel_id, track, count, origin').eq('form_id', formId)
			)
		).toEqual([{ personnel_id: counted, track: 'all', count: 2, origin: 'typed' }]);

		await port.setRosterStartingNumbers(org.orgId, {
			assignmentTypeId: type,
			formId,
			today: today(),
			numbers: numbers(was),
			repicks: []
		});
		expect(await must(db.service.from('roster_starting_numbers').select('personnel_id').eq('form_id', formId))).toEqual(
			[{ personnel_id: was }]
		);
	});

	it('locks the numbers once duty has been pulled on the form', async () => {
		const org = await calendarOrganization();
		const port = await org.port('configure');
		const { type, formId } = await startedRoster(org);
		await org.seedAssignment(type, today(), await org.addPerson());

		await expectUnavailable(
			port.setRosterStartingNumbers(org.orgId, {
				assignmentTypeId: type,
				formId,
				today: today(),
				numbers: numbers(await org.addPerson()),
				repicks: []
			}),
			409,
			STARTING_NUMBERS_LOCKED
		);
	});

	it('refuses a form that has closed or been replaced, and a repick that is not a roster day held as seen', async () => {
		const org = await calendarOrganization();
		const port = await org.port('configure');
		const { type, formId } = await startedRoster(org);
		const [held, other] = [await org.addPerson(), await org.addPerson()];
		await org.seedAssignment(type, day(2), held);
		const write = (overrides: object) =>
			port.setRosterStartingNumbers(org.orgId, {
				assignmentTypeId: type,
				formId,
				today: today(),
				numbers: [],
				repicks: [],
				...overrides
			});

		await expectUnavailable(write({ formId: randomUUID() }), 409, ROSTER_CHANGED);
		// A manual assignment is not a roster day, so it cannot be repicked.
		await expectUnavailable(write({ repicks: [{ date: day(2), assigneeId: other, was: held }] }), 409, ROSTER_CHANGED);
		await expectUnavailable(write({ repicks: [{ date: day(6), assigneeId: other, was: held }] }), 409, ROSTER_CHANGED);
		expect(await org.stored()).toMatchObject([{ assignee_id: held }]);
	});

	it('refuses a device date more than a day off, an unknown duty and a duty that is not a roster', async () => {
		const org = await calendarOrganization();
		const port = await org.port('configure');
		const { type, formId } = await startedRoster(org);
		const group = await org.addAssignmentType('group');
		const write = (overrides: object) =>
			port.setRosterStartingNumbers(org.orgId, {
				assignmentTypeId: type,
				formId,
				today: today(),
				numbers: [],
				repicks: [],
				...overrides
			});

		await expectUnavailable(write({ today: day(2) }), 400, DEVICE_DATE_MESSAGE);
		await expectUnavailable(write({ assignmentTypeId: randomUUID() }), 404, 'That duty roster is no longer available.');
		await expectUnavailable(write({ assignmentTypeId: group }), 404, 'That duty roster is no longer available.');
	});

	it('refuses a track the form does not use, a repeated person and a repick on or before today', async () => {
		const org = await calendarOrganization();
		const port = await org.port('configure');
		const { type, formId } = await startedRoster(org);
		const [person, other] = [await org.addPerson(), await org.addPerson()];
		const write = (overrides: object) =>
			port.setRosterStartingNumbers(org.orgId, {
				assignmentTypeId: type,
				formId,
				today: today(),
				numbers: [],
				repicks: [],
				...overrides
			});

		await expectUnavailable(
			write({ numbers: [{ personId: person, track: 'weekend', count: 1 }] }),
			400,
			'Invalid starting numbers'
		);
		await expectUnavailable(write({ numbers: numbers(person, person) }), 400, 'Invalid starting numbers');
		await expectUnavailable(
			write({ repicks: [{ date: today(), assigneeId: other, was: person }] }),
			400,
			'Invalid starting numbers'
		);
		await expectUnavailable(
			write({ numbers: [{ personId: person, track: 'all', count: 10000 }] }),
			400,
			'Invalid starting numbers'
		);
	});

	it('refuses a person of another Organization', async () => {
		const org = await calendarOrganization();
		const stranger = await calendarOrganization();
		const port = await org.port('configure');
		const { type, formId } = await startedRoster(org);

		await expectUnavailable(
			port.setRosterStartingNumbers(org.orgId, {
				assignmentTypeId: type,
				formId,
				today: today(),
				numbers: numbers(await stranger.addPerson()),
				repicks: []
			}),
			404,
			'That duty roster is no longer available.'
		);
	});

	it('needs configure access to the Calendar, not only operate access', async () => {
		const org = await calendarOrganization();
		const port = await org.port('operate');
		const { type, formId } = await startedRoster(org);

		await expectUnavailable(
			port.setRosterStartingNumbers(org.orgId, {
				assignmentTypeId: type,
				formId,
				today: today(),
				numbers: [],
				repicks: []
			}),
			403,
			NO_CONFIGURE
		);
	});
});
