import { describe, expect, it } from 'vitest';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import type { Group, Personnel } from '$features/personnel/contracts';
import { computeTimeAway, type TimeAwayInput } from './timeAway';

function person(id: string, lastName: string, groupId: string | null, rank = 'SGT'): Personnel {
	return { id, rank, lastName, firstName: 'Pat', mos: '11B', clinicRole: '', groupId, groupName: '' };
}

function away(
	id: string,
	personnelId: string,
	statusTypeId: string,
	startDate: string,
	endDate: string
): AvailabilityEntry {
	return { id, personnelId, statusTypeId, startDate, endDate, note: null };
}

function status(id: string, name: string, sortOrder: number): StatusType {
	return {
		id,
		name,
		color: `#00000${sortOrder}`,
		textColor: '#ffffff',
		shortLabel: null,
		archivedAt: null,
		rosterEffect: 'A',
		sortOrder
	};
}

const statusTypes = [
	status('leave', 'Leave', 0),
	status('tdy', 'TDY', 1),
	status('appt', 'Appt', 2),
	status('sick', 'Sick', 3)
];
const groups: Group[] = [
	{ id: 'alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 },
	{ id: 'bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 }
];
const able = person('able', 'Able', 'alpha');
const adams = person('adams', 'Adams', 'alpha');
const baker = person('baker', 'Baker', 'bravo');
const bell = person('bell', 'Bell', 'bravo');

const entries: AvailabilityEntry[] = [
	away('e1', 'able', 'leave', '2026-02-27', '2026-03-03'),
	away('e2', 'able', 'tdy', '2026-03-08', '2026-03-14'),
	away('e3', 'adams', 'leave', '2026-03-04', '2026-03-05'),
	away('e4', 'adams', 'appt', '2026-03-05', '2026-03-06'),
	away('e5', 'adams', 'tdy', '2026-03-30', '2026-04-02'),
	away('e6', 'adams', 'appt', '2026-03-20', '2026-03-21'),
	away('e7', 'baker', 'sick', '2026-03-02', '2026-03-03'),
	away('e8', 'bell', 'leave', '2026-03-01', '2026-03-10'),
	away('e9', 'bell', 'leave', '2026-02-01', '2026-02-05')
];

function report(overrides: Partial<TimeAwayInput> = {}) {
	return computeTimeAway({
		personnel: [able, adams, baker, bell],
		entries,
		statusTypes,
		awayStatusTypeIds: new Set(['leave', 'tdy', 'appt']),
		groups,
		showSubGroups: true,
		startDate: '2026-03-01',
		endDate: '2026-03-10',
		...overrides
	});
}

describe('computeTimeAway', () => {
	it('counts the share of person-days away over the span only', () => {
		const result = report();

		expect(result.spanDays).toBe(10);
		expect(result.personDays).toBe(40);
		expect(result.awayDays).toBe(19);
		expect(result.awayShare).toBe(0.475);
		expect(result.averagePerPerson).toBe(4.75);
		expect(result.neverAway).toBe(1);
	});

	it('counts a day once for a person, under the first entry that covers it, and clips entries to the span', () => {
		const people = Object.fromEntries(report().people.map((entry) => [entry.person.id, entry]));

		expect(people.able.totalDays).toBe(6);
		expect(people.able.byStatus).toEqual([
			{ statusTypeId: 'leave', days: 3 },
			{ statusTypeId: 'tdy', days: 3 }
		]);
		expect(people.adams.byStatus).toEqual([
			{ statusTypeId: 'leave', days: 2 },
			{ statusTypeId: 'appt', days: 1 }
		]);
		expect(people.adams.totalDays).toBe(3);
		expect(people.bell.totalDays).toBe(10);
	});

	it('leaves out statuses that do not count as away, from days and from next out alike', () => {
		const people = Object.fromEntries(report().people.map((entry) => [entry.person.id, entry]));
		expect(people.baker.totalDays).toBe(0);

		const sickCounts = Object.fromEntries(
			report({ awayStatusTypeIds: new Set(['sick']) }).people.map((entry) => [entry.person.id, entry.totalDays])
		);
		expect(sickCounts).toEqual({ able: 0, adams: 0, baker: 2, bell: 0 });
	});

	it('finds the next day out after the span, and whether the person never came back', () => {
		const people = Object.fromEntries(report().people.map((entry) => [entry.person.id, entry]));

		expect(people.able.nextOut).toEqual({ statusTypeId: 'tdy', date: '2026-03-11', ongoing: true });
		expect(people.adams.nextOut).toEqual({ statusTypeId: 'appt', date: '2026-03-20', ongoing: false });
		expect(people.baker.nextOut).toBeNull();
		expect(people.bell.nextOut).toBeNull();
		expect(people.able.departsAgain).toBeNull();
		expect(people.adams.departsAgain).toBe('2026-03-20');
	});

	it('reads back-to-back entries as one stretch away, and a later departure after a return as leaving again', () => {
		const result = report({
			personnel: [bell],
			entries: [
				away('b1', 'bell', 'leave', '2026-03-01', '2026-03-10'),
				away('b2', 'bell', 'tdy', '2026-03-11', '2026-03-15'),
				away('b3', 'bell', 'appt', '2026-03-20', '2026-03-25')
			]
		});

		expect(result.people[0]).toMatchObject({
			nextOut: { statusTypeId: 'tdy', date: '2026-03-11', ongoing: true },
			departsAgain: '2026-03-20'
		});
	});

	it('does not read a stretch that runs on into the next day as leaving again', () => {
		const result = report({
			personnel: [bell],
			entries: [
				away('b1', 'bell', 'leave', '2026-03-01', '2026-03-10'),
				away('b2', 'bell', 'tdy', '2026-03-11', '2026-03-20')
			]
		});

		expect(result.people[0]).toMatchObject({
			nextOut: { statusTypeId: 'tdy', date: '2026-03-11', ongoing: true },
			departsAgain: null
		});
	});

	it('reads as nobody away for an empty selection, with no NaN', () => {
		const result = report({ personnel: [] });

		expect(result).toMatchObject({ peopleCount: 0, personDays: 0, awayDays: 0, awayShare: 0, averagePerPerson: 0 });
		expect(result.byStatus).toEqual([]);
		expect(result.groups).toEqual([]);
	});
});
