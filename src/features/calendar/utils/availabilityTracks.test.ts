import { afterEach, describe, expect, it } from 'vitest';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import { buildAvailabilityTracks } from './availabilityTracks';
import { dayWindow, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

const leave: StatusType = {
	id: 'leave',
	name: 'Leave',
	color: '#16a34a',
	textColor: '#ffffff',
	shortLabel: null,
	rosterEffect: 'A',
	sortOrder: 0,
	archivedAt: null
};

function entry(id: string, personnelId: string, startDate: string, endDate: string, statusTypeId = 'leave') {
	return { id, personnelId, statusTypeId, startDate, endDate, note: null } satisfies AvailabilityEntry;
}

describe('day numbers', () => {
	const originalTimezone = process.env.TZ;
	afterEach(() => {
		if (originalTimezone === undefined) delete process.env.TZ;
		else process.env.TZ = originalTimezone;
	});

	it('steps one day across the spring daylight-saving change', () => {
		process.env.TZ = 'America/Los_Angeles';

		expect(toDayNumber('2026-03-09') - toDayNumber('2026-03-08')).toBe(1);
		expect(fromDayNumber(toDayNumber('2026-03-08') + 1)).toBe('2026-03-09');
	});
});

describe('buildAvailabilityTracks', () => {
	it('groups entries by person in start order and drops entries whose status is gone', () => {
		const tracks = buildAvailabilityTracks(
			[
				entry('b', 'p1', '2026-10-05', '2026-10-06'),
				entry('c', 'p2', '2026-10-01', '2026-10-01'),
				entry('a', 'p1', '2026-10-05', '2026-10-09'),
				entry('z', 'p1', '2026-10-02', '2026-10-02'),
				entry('gone', 'p1', '2026-10-01', '2026-10-01', 'deleted-status')
			],
			[leave]
		);

		expect(tracks.spans('p1').map((span) => span.entry.id)).toEqual(['z', 'a', 'b']);
		expect(tracks.spans('p2').map((span) => span.entry.id)).toEqual(['c']);
		expect(tracks.spans('nobody')).toEqual([]);
	});

	it('counts each person out once per day, however many of their entries overlap', () => {
		const tracks = buildAvailabilityTracks(
			[
				entry('a1', 'p1', '2026-09-28', '2026-10-02'),
				entry('a2', 'p1', '2026-10-02', '2026-10-03'),
				entry('a3', 'p1', '2026-10-05', '2026-10-05'),
				entry('b1', 'p2', '2026-10-03', '2026-10-04'),
				entry('c1', 'p3', '2026-10-01', '2026-10-07')
			],
			[leave]
		);

		expect(tracks.outCounts(['p1', 'p2'], dayWindow('2026-10-01', 6))).toEqual([1, 1, 2, 1, 1, 0]);
	});
});
