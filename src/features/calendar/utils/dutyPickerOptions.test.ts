import { describe, expect, it } from 'vitest';
import type { AssignmentType, AvailabilityEntry, RosterDay } from '$features/calendar/contracts';
import type { Personnel } from '$features/personnel/contracts';
import { dutyPickerOptions, type DutyPickerInput } from './dutyPickerOptions';
import { indexDutyAvailability } from './dutyReadModel';

const staffDuty: AssignmentType = {
	id: 'sd',
	name: 'Staff Duty',
	shortName: 'SD',
	assignTo: 'personnel',
	color: '#b91c1c',
	poolRules: null,
	weekendMode: 'same',
	excusals: [{ personId: 'p-kim', reason: 'Excused', startsOn: '2026-01-01' }],
	showOnCalendar: true,
	sortOrder: 0
};

function person(id: string, rank: string, lastName: string, firstName: string): Personnel {
	return { id, rank, lastName, firstName, mos: '', clinicRole: '', groupId: null, groupName: '' };
}

function leave(personnelId: string, startDate: string, endDate: string): AvailabilityEntry {
	return { id: `${personnelId}-${startDate}`, personnelId, statusTypeId: 'leave', startDate, endDate };
}

const roster = [
	person('p-ortiz-b', 'SPC', 'Ortiz', 'Lucia'),
	person('p-kim', 'SGT', 'Kim', 'Jae-won'),
	person('p-ortiz-a', 'PFC', 'Ortiz', 'Lucia'),
	person('p-reed', 'PV2', 'Reed', 'Sam'),
	person('p-hale', 'SSG', 'Hale', 'Corey'),
	person('p-ortiz-c', 'SGT', 'Ortiz', 'Ana'),
	person('p-liang', 'SPC', 'Liang', 'Wei')
];

function options(overrides: { entries?: AvailabilityEntry[] } & Partial<DutyPickerInput> = {}) {
	const { entries = [], ...input } = overrides;
	return dutyPickerOptions({
		type: staffDuty,
		dateKey: '2026-10-27',
		personnel: roster,
		groups: [],
		availabilityByPerson: indexDutyAvailability(entries),
		statusTypes: [
			{
				id: 'leave',
				name: 'Leave',
				color: '#16a34a',
				textColor: '#fff',
				shortLabel: null,
				rosterEffect: 'A',
				sortOrder: 0,
				archivedAt: null
			},
			{
				id: 'appointment',
				name: 'Appointment',
				color: '#2563eb',
				textColor: '#fff',
				shortLabel: null,
				rosterEffect: 'available',
				sortOrder: 1,
				archivedAt: null
			}
		],
		currentAssigneeId: 'p-hale',
		...input
	});
}

describe('dutyPickerOptions', () => {
	it('keeps an excused person out of the off-roster search list, as it does without a roster', () => {
		const roster: RosterDay = { track: null, pool: ['p-reed'] };

		expect(options({ roster }).map((option) => option.id)).not.toContain('p-kim');
	});

	it('keeps an unavailable person, naming every covering entry', () => {
		const result = options({
			entries: [
				leave('p-liang', '2026-10-26', '2026-11-03'),
				leave('p-liang', '2026-10-27', '2026-10-27'),
				leave('p-hale', '2026-10-20', '2026-10-26'),
				leave('p-reed', '2026-10-28', '2026-10-30')
			]
		});

		const unavailable = result.find((option) => option.id === 'p-liang');
		expect(unavailable).toMatchObject({ unavailable: expect.stringContaining('26 Oct – 3 Nov') });
		expect(unavailable).toMatchObject({ unavailable: expect.stringContaining('27 Oct') });
		expect(result.find((option) => option.id === 'p-hale')).toMatchObject({ unavailable: undefined });
		expect(result.find((option) => option.id === 'p-reed')).toMatchObject({ unavailable: undefined });
	});

	it('offers a person whose only status that day is Still available, with or without a roster', () => {
		const entries: AvailabilityEntry[] = [
			{
				id: 'a-reed',
				personnelId: 'p-reed',
				statusTypeId: 'appointment',
				startDate: '2026-10-27',
				endDate: '2026-10-27'
			},
			{
				id: 'a-liang',
				personnelId: 'p-liang',
				statusTypeId: 'appointment',
				startDate: '2026-10-27',
				endDate: '2026-10-27'
			},
			leave('p-liang', '2026-10-27', '2026-10-27')
		];
		const unavailableOf = (result: ReturnType<typeof options>) =>
			result.flatMap((option) =>
				option.kind === 'personnel' && (option.id === 'p-reed' || option.id === 'p-liang')
					? [[option.id, option.unavailable]]
					: []
			);

		expect(unavailableOf(options({ entries }))).toEqual([
			['p-liang', 'Leave 27 Oct'],
			['p-reed', undefined]
		]);
		expect(unavailableOf(options({ entries, roster: { track: null, pool: ['p-reed', 'p-liang'] } }))).toEqual([
			['p-reed', undefined],
			['p-liang', 'Leave 27 Oct']
		]);
		expect(unavailableOf(options({ entries, roster: { track: null, pool: ['p-hale'] } }))).toEqual([
			['p-liang', 'Leave 27 Oct'],
			['p-reed', undefined]
		]);
	});
});
