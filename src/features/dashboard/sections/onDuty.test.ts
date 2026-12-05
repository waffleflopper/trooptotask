import { describe, expect, it } from 'vitest';
import type { AvailabilityEntry } from '$features/calendar/contracts';
import type { Personnel } from '$features/personnel/contracts';
import type { DashboardInputs } from './dashboardInputs';
import { comingAndGoing } from './onDuty';

function person(id: string, rank: string, lastName: string): Personnel {
	return { id, rank, lastName, firstName: 'A', mos: '68W', clinicRole: '', groupId: 'alpha', groupName: 'Alpha' };
}

function entry(id: string, personnelId: string, startDate: string, endDate: string): AvailabilityEntry {
	return { id, personnelId, statusTypeId: 'leave', startDate, endDate } as AvailabilityEntry;
}

function inputs(loaded: Partial<DashboardInputs>): DashboardInputs {
	return {
		today: '2026-10-19',
		timeZone: 'UTC',
		forecastDays: [],
		personnel: [person('p-okafor', 'SSG', 'Okafor'), person('p-liang', 'SPC', 'Liang')],
		availability: [],
		statusTypes: [
			{
				id: 'leave',
				name: 'Leave',
				color: '#336699',
				textColor: '#ffffff',
				shortLabel: null,
				rosterEffect: 'available',
				sortOrder: 0,
				archivedAt: null
			}
		],
		groups: [{ id: 'alpha', name: 'Alpha Platoon', sortOrder: 0, parentId: null, depth: 1 as const }],
		specialDays: [],
		assignmentTypes: [],
		assignments: [],
		page: {} as DashboardInputs['page'],
		...loaded
	};
}

describe('comingAndGoing', () => {
	it('lists departures and returns inside the window soonest first, returning the day after a status ends', () => {
		const changes = comingAndGoing(
			inputs({
				availability: [
					entry('leave-okafor', 'p-okafor', '2026-10-21', '2026-10-23'),
					entry('leave-liang', 'p-liang', '2026-10-10', '2026-10-19'),
					entry('later', 'p-liang', '2026-10-27', '2026-10-30')
				]
			}),
			7
		);

		expect(changes).toEqual([
			{
				id: 'leave-liang:returning',
				date: '2026-10-20',
				direction: 'returning',
				personName: 'SPC Liang',
				label: 'Returning'
			},
			{
				id: 'leave-okafor:leaving',
				date: '2026-10-21',
				direction: 'leaving',
				personName: 'SSG Okafor',
				label: 'Leave'
			},
			{
				id: 'leave-okafor:returning',
				date: '2026-10-24',
				direction: 'returning',
				personName: 'SSG Okafor',
				label: 'Returning'
			}
		]);
	});

	it('treats back-to-back statuses as one absence, back on the first uncovered day', () => {
		const changes = comingAndGoing(
			inputs({
				availability: [
					entry('leave', 'p-okafor', '2026-10-12', '2026-10-19'),
					entry('tdy', 'p-okafor', '2026-10-20', '2026-10-22'),
					entry('leave-liang', 'p-liang', '2026-10-21', '2026-10-22'),
					entry('tdy-liang', 'p-liang', '2026-10-23', '2026-10-24')
				]
			}),
			7
		);

		expect(changes.map(({ id, date, label }) => [id, date, label])).toEqual([
			['leave-liang:leaving', '2026-10-21', 'Leave'],
			['leave:returning', '2026-10-23', 'Returning'],
			['leave-liang:returning', '2026-10-25', 'Returning']
		]);
	});

	it('returns a Person once when two overlapping statuses end on the same day', () => {
		const changes = comingAndGoing(
			inputs({
				availability: [
					entry('leave', 'p-okafor', '2026-10-15', '2026-10-20'),
					entry('appointment', 'p-okafor', '2026-10-18', '2026-10-20')
				]
			}),
			7
		);

		expect(changes.map(({ id, date }) => [id, date])).toEqual([['leave:returning', '2026-10-21']]);
	});

	it('leaves out a Person outside the roster', () => {
		expect(comingAndGoing(inputs({ availability: [entry('x', 'p-bravo', '2026-10-21', '2026-10-22')] }), 7)).toEqual(
			[]
		);
	});
});
