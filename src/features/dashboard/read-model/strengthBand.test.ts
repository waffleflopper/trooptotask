import { describe, expect, it } from 'vitest';
import type { AvailabilityEntry, SpecialDay, StatusType } from '$features/calendar/contracts';
import type { Group, Personnel } from '$features/personnel/contracts';
import { buildStrengthBand, compactCount, formatForecastHeadline, type StrengthInputs } from './strengthBand';

const TODAY = '2026-10-19';
const DAYS = [
	'2026-10-19',
	'2026-10-20',
	'2026-10-21',
	'2026-10-22',
	'2026-10-23',
	'2026-10-24',
	'2026-10-25',
	'2026-10-26',
	'2026-10-27',
	'2026-10-28',
	'2026-10-29',
	'2026-10-30',
	'2026-10-31',
	'2026-11-01'
];

const STATUS_TYPES: StatusType[] = [
	{
		id: 'sick',
		name: 'Sick',
		color: '#d9473f',
		textColor: '#fff',
		shortLabel: null,
		rosterEffect: 'available',
		sortOrder: 4,
		archivedAt: null
	},
	{
		id: 'leave',
		name: 'Leave',
		color: '#5fb37a',
		textColor: '#fff',
		shortLabel: null,
		rosterEffect: 'available',
		sortOrder: 0,
		archivedAt: null
	},
	{
		id: 'tdy',
		name: 'TDY',
		color: '#9a7ae0',
		textColor: '#fff',
		shortLabel: null,
		rosterEffect: 'available',
		sortOrder: 1,
		archivedAt: null
	},
	{
		id: 'appt',
		name: 'Appt',
		color: '#e08a3c',
		textColor: '#fff',
		shortLabel: null,
		rosterEffect: 'available',
		sortOrder: 3,
		archivedAt: null
	}
];

function people(count: number, groupId: string | null = 'alpha', from = 1): Personnel[] {
	return Array.from({ length: count }, (_, index) => {
		const n = from + index;
		return {
			id: `p${n}`,
			rank: 'SPC',
			lastName: `Last${n}`,
			firstName: `First${n}`,
			mos: '68W',
			clinicRole: '',
			groupId,
			groupName: ''
		};
	});
}

let entryId = 0;
function away(ids: string[], statusTypeId: string, startDate: string, endDate: string): AvailabilityEntry[] {
	return ids.map((personnelId) => ({ id: `e${++entryId}`, personnelId, statusTypeId, startDate, endDate }));
}

function ids(from: number, to: number): string[] {
	return Array.from({ length: to - from + 1 }, (_, index) => `p${from + index}`);
}

function band(overrides: Partial<StrengthInputs>) {
	return buildStrengthBand({
		today: TODAY,
		forecastDays: DAYS,
		personnel: people(22),
		availability: [],
		statusTypes: STATUS_TYPES,
		specialDays: [],
		groups: [{ id: 'alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const }],
		floorPercent: 80,
		...overrides
	});
}

function headlineOf(result: ReturnType<typeof band>) {
	return { headline: result.headline, text: formatForecastHeadline(result.headline, TODAY) };
}

function groupRows(result: ReturnType<typeof band>) {
	return result.groups.sets.flatMap((set) => [set.top, ...set.below]);
}

function flaggedDates(result: ReturnType<typeof band>): string[] {
	return result.forecast.filter((column) => column.belowFloor).map((column) => column.date);
}

describe('forecast headline (frame 03)', () => {
	it('A: names the first run of duty days under the floor', () => {
		const result = band({
			availability: [
				...away(ids(1, 3), 'leave', '2026-10-19', '2026-11-01'),
				...away(ids(4, 6), 'tdy', '2026-10-26', '2026-10-29')
			]
		});

		expect(flaggedDates(result)).toEqual(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29']);
		expect(headlineOf(result)).toEqual({
			headline: { kind: 'dips', floorPercent: 80, from: '2026-10-26', days: 4 },
			text: 'Below 80% on 4 days, from Monday 26th'
		});
	});

	it('C: a single flagged duty day with one-person variation reads as a dip, not steady', () => {
		const result = band({
			floorPercent: 95,
			availability: [
				...away(['p1'], 'leave', '2026-10-19', '2026-11-01'),
				...away(['p2'], 'appt', '2026-10-21', '2026-10-21')
			]
		});

		expect(flaggedDates(result)).toEqual(['2026-10-21']);
		expect(headlineOf(result)).toEqual({
			headline: { kind: 'dips', floorPercent: 95, from: '2026-10-21', days: 1 },
			text: 'Below 95% on Wednesday 21st'
		});
	});

	it('D: starts the run at today and names the duty day it recovers', () => {
		const result = band({ availability: away(ids(1, 6), 'sick', '2026-10-19', '2026-10-21') });

		expect(flaggedDates(result)).toEqual(['2026-10-19', '2026-10-20', '2026-10-21']);
		expect(result.bottomLine).toMatchObject({ available: 16, assigned: 22, percent: 73, belowFloor: true });
		expect(headlineOf(result)).toEqual({
			headline: { kind: 'underToday', floorPercent: 80, backAbove: '2026-10-22' },
			text: 'Below 80% today, back above on Thursday'
		});
	});
});

describe('duty days', () => {
	it('never flags a weekend that falls under the floor', () => {
		const result = band({ availability: away(ids(1, 6), 'leave', '2026-10-24', '2026-10-25') });

		expect(result.forecast.slice(5, 7)).toMatchObject([
			{ date: '2026-10-24', isDutyDay: false, available: 16, belowFloor: false },
			{ date: '2026-10-25', isDutyDay: false, available: 16, belowFloor: false }
		]);
		expect(flaggedDates(result)).toEqual([]);
	});

	it('never flags a stored closure day that falls under the floor', () => {
		const availability = away(ids(1, 6), 'sick', '2026-10-21', '2026-10-21');
		const closure: SpecialDay = { id: 'c1', date: '2026-10-21', name: 'Unit closure', type: 'org-closure' };

		expect(flaggedDates(band({ availability }))).toEqual(['2026-10-21']);
		expect(flaggedDates(band({ availability, specialDays: [closure] }))).toEqual([]);
		expect(band({ availability, specialDays: [closure] }).forecast[2]).toMatchObject({
			date: '2026-10-21',
			isDutyDay: false
		});
	});
});

describe('people, not entries', () => {
	it('counts a person with overlapping entries once and shows the status first in catalog order', () => {
		const result = band({
			availability: [
				...away(['p1'], 'sick', '2026-10-19', '2026-10-19'),
				...away(['p1'], 'leave', '2026-10-18', '2026-10-25'),
				...away(['p1'], 'appt', '2026-10-26', '2026-10-27'),
				...away(['p2'], 'tdy', '2026-10-19', '2026-10-22')
			]
		});

		expect(result.bottomLine.available).toBe(20);
		expect(result.bottomLine.strip).toEqual([
			{ statusTypeId: null, count: 20 },
			{ statusTypeId: 'leave', count: 1 },
			{ statusTypeId: 'tdy', count: 1 }
		]);
		expect(result.bottomLine.outPeople).toEqual([
			{
				personnelId: 'p1',
				name: 'SPC Last1, First1',
				statusTypeId: 'leave',
				back: '2026-10-28',
				backLabel: 'back 28 Oct'
			},
			{
				personnelId: 'p2',
				name: 'SPC Last2, First2',
				statusTypeId: 'tdy',
				back: '2026-10-23',
				backLabel: 'back 23 Oct'
			}
		]);
		expect(result.forecast[0].byStatus).toEqual([
			{ statusTypeId: 'leave', count: 1 },
			{ statusTypeId: 'tdy', count: 1 }
		]);
		expect(result.groups.sets).toEqual([
			{
				top: {
					id: 'alpha',
					name: 'Alpha',
					level: 0,
					subtotal: false,
					available: 20,
					assigned: 22,
					percent: 91,
					belowFloor: false
				},
				below: []
			}
		]);
	});

	it('ignores entries for people outside the scoped roster', () => {
		const result = band({ availability: away(['p99'], 'leave', '2026-10-19', '2026-10-25') });

		expect(result.bottomLine).toMatchObject({ available: 22, outPeople: [] });
	});
});

describe('the floor compares the exact fraction', () => {
	it('flags 159 of 200, which shows as 80%, under an 80% floor', () => {
		const result = band({ personnel: people(200), availability: away(ids(1, 41), 'sick', TODAY, TODAY) });

		expect(result.bottomLine).toMatchObject({ available: 159, assigned: 200, percent: 80, belowFloor: true });
		expect(groupRows(result).map((row) => [row.percent, row.belowFloor])).toEqual([[80, true]]);
	});

	it('does not flag 160 of 200, exactly at an 80% floor', () => {
		const result = band({ personnel: people(200), availability: away(ids(1, 40), 'sick', TODAY, TODAY) });

		expect(result.bottomLine).toMatchObject({ available: 160, assigned: 200, percent: 80, belowFloor: false });
		expect(groupRows(result).map((row) => [row.percent, row.belowFloor])).toEqual([[80, false]]);
	});
});

describe('sub-groups', () => {
	const group = (id: string, name: string, parentId: string | null, depth: 1 | 2 | 3, sortOrder = 0): Group => ({
		id,
		name,
		sortOrder,
		parentId,
		depth
	});
	const platoon = group('plt', '1st Platoon', null, 1, 0);
	const squad1 = group('sq1', '1st Squad', 'plt', 2, 0);
	const alpha = group('ta', 'Alpha Team', 'sq1', 3, 0);
	const bravo = group('tb', 'Bravo Team', 'sq1', 3, 1);
	const squad2 = group('sq2', '2nd Squad', 'plt', 2, 1);
	const section = group('hq', 'HQ Section', null, 1, 1);
	const personnel = [
		...people(2, 'plt', 1),
		...people(1, 'sq1', 3),
		...people(3, 'ta', 4),
		...people(2, 'tb', 7),
		...people(2, 'sq2', 9),
		...people(3, 'hq', 11),
		...people(1, null, 14)
	];
	const availability = away(['p1', 'p4', 'p9', 'p11'], 'sick', TODAY, TODAY);

	function strength(
		groups: Group[],
		showSubGroups: boolean,
		scoped: Personnel[] = personnel
	): { rows: (string | number | boolean)[][]; leafTotal: string; headline: string } {
		const result = band({ personnel: scoped, groups, availability, showSubGroups });
		const rows = groupRows(result);
		const leaves = rows.filter((row) => !row.subtotal);
		return {
			rows: rows.map((row) => [row.name, row.level, row.subtotal, `${row.available}/${row.assigned}`]),
			leafTotal: `${leaves.reduce((sum, row) => sum + row.available, 0)}/${leaves.reduce((sum, row) => sum + row.assigned, 0)}`,
			headline: `${result.bottomLine.available}/${result.bottomLine.assigned}`
		};
	}

	const catalog = [platoon, squad1, alpha, bravo, squad2, section];

	it('on, lists each top-level Group lowest first with its HQ and sub-groups in tree order', () => {
		expect(strength(catalog, true)).toEqual({
			rows: [
				['HQ Section', 0, false, '2/3'],
				['1st Platoon', 0, true, '7/10'],
				['1st Platoon HQ', 1, false, '1/2'],
				['1st Squad', 1, true, '5/6'],
				['1st Squad HQ', 2, false, '1/1'],
				['Alpha Team', 2, false, '2/3'],
				['Bravo Team', 2, false, '2/2'],
				['2nd Squad', 1, false, '1/2'],
				['Unassigned', 0, false, '1/1']
			],
			leafTotal: '10/14',
			headline: '10/14'
		});
	});

	it('gives a squad leader their teams on and one squad row off, with no Unassigned row', () => {
		const squad = personnel.slice(2, 8);

		expect(strength([squad1, alpha, bravo], true, squad)).toEqual({
			rows: [
				['1st Squad', 0, true, '5/6'],
				['1st Squad HQ', 1, false, '1/1'],
				['Alpha Team', 1, false, '2/3'],
				['Bravo Team', 1, false, '2/2']
			],
			leafTotal: '5/6',
			headline: '5/6'
		});
		expect(strength([squad1, alpha, bravo], false, squad).rows).toEqual([['1st Squad', 0, false, '5/6']]);
	});
});

describe('compactCount', () => {
	it.each([
		[0, '0'],
		[999, '999'],
		[1000, '1k'],
		[1234, '1.2k'],
		[9949, '9.9k'],
		[9950, '10k'],
		[12_345, '12k'],
		[104_000, '104k']
	])('shows %i as %s', (count, shown) => {
		expect(compactCount(count)).toBe(shown);
	});
});
