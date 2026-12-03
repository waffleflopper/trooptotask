import { describe, expect, it } from 'vitest';
import { formatDate } from '$lib/utils/dates';
import {
	calendarPeriod,
	calendarViewCoverage,
	chunkCalendarReadRange,
	extendLoadedRange,
	getCalendarRangeGaps,
	initialCalendarCoverage,
	longRangeDates,
	planCalendarRangeReads,
	shiftCalendarPeriod,
	weekDates,
	type CalendarBufferedRange
} from './calendarRange';

describe('calendarViewCoverage', () => {
	it('reads availability and assignments for the visible month only', () => {
		expect(calendarViewCoverage(new Date(2027, 0, 15), 'month', '2027-01-15')).toEqual({
			availability: { rangeStart: '2027-01-01', rangeEnd: '2027-01-31' },
			assignments: { rangeStart: '2027-01-01', rangeEnd: '2027-01-31' }
		});
	});

	it('reads all three months of a 3-Month view that ends in the next year', () => {
		expect(calendarViewCoverage(new Date(2026, 10, 18), '3-month', '2026-11-18')).toEqual({
			availability: { rangeStart: '2026-11-01', rangeEnd: '2027-01-31' },
			assignments: { rangeStart: '2026-11-01', rangeEnd: '2027-01-31' }
		});
	});

	it('starts availability at today when today falls within 90 days before the view, and not when it falls earlier', () => {
		expect(calendarViewCoverage(new Date(2026, 10, 1), 'month', '2026-10-20').availability).toEqual({
			rangeStart: '2026-10-20',
			rangeEnd: '2026-11-30'
		});
		expect(calendarViewCoverage(new Date(2027, 2, 1), 'month', '2026-10-20').availability).toEqual({
			rangeStart: '2027-03-01',
			rangeEnd: '2027-03-31'
		});
	});

	it('seeds the bootstrap with the anchor month and the month after it', () => {
		expect(initialCalendarCoverage(new Date(2026, 3, 10), '2026-04-10')).toEqual({
			availability: { rangeStart: '2026-04-01', rangeEnd: '2026-05-31' },
			assignments: { rangeStart: '2026-04-01', rangeEnd: '2026-05-31' }
		});
	});

	it('starts availability for a later anchor month on the day before the server day, so a viewer still on yesterday needs no read', () => {
		expect(initialCalendarCoverage(new Date(2026, 10, 1), '2026-10-21')).toEqual({
			availability: { rangeStart: '2026-10-20', rangeEnd: '2026-12-31' },
			assignments: { rangeStart: '2026-11-01', rangeEnd: '2026-12-31' }
		});
		expect(
			planCalendarRangeReads(
				initialCalendarCoverage(new Date(2026, 10, 1), '2026-10-21'),
				calendarViewCoverage(new Date(2026, 10, 1), 'month', '2026-10-20')
			)
		).toEqual([]);
	});

	it('covers viewers behind, on and ahead of the server day when the read-back starts on the server day', () => {
		const january = new Date(2027, 0, 1);
		expect(initialCalendarCoverage(january, '2026-10-03')).toEqual({
			availability: { rangeStart: '2026-10-03', rangeEnd: '2027-02-28' },
			assignments: { rangeStart: '2027-01-01', rangeEnd: '2027-02-28' }
		});
		expect(
			['2026-10-02', '2026-10-03', '2026-10-04'].map((viewerDay) =>
				planCalendarRangeReads(
					initialCalendarCoverage(january, '2026-10-03'),
					calendarViewCoverage(january, 'month', viewerDay)
				)
			)
		).toEqual([[], [], []]);
	});

	it('starts availability where the read-back starts for a server day just before or after it', () => {
		const january = new Date(2027, 0, 1);
		expect(initialCalendarCoverage(january, '2026-10-02').availability.rangeStart).toBe('2026-10-03');
		expect(initialCalendarCoverage(january, '2026-10-04').availability.rangeStart).toBe('2026-10-03');
		expect(initialCalendarCoverage(january, '2026-10-01').availability.rangeStart).toBe('2027-01-01');
	});
});

describe('planCalendarRangeReads', () => {
	const loaded = {
		availability: { rangeStart: '2026-10-01', rangeEnd: '2026-11-30' },
		assignments: { rangeStart: '2026-07-03', rangeEnd: '2026-11-30' }
	};

	it('reads nothing for the next month the bootstrap already holds', () => {
		expect(planCalendarRangeReads(loaded, calendarViewCoverage(new Date(2026, 10, 1), 'month', '2026-10-20'))).toEqual(
			[]
		);
	});

	it('shares one read when both collections miss the same month', () => {
		expect(planCalendarRangeReads(loaded, calendarViewCoverage(new Date(2026, 11, 1), 'month', '2026-10-20'))).toEqual([
			{ rangeStart: '2026-12-01', rangeEnd: '2026-12-31', collections: ['availability', 'assignments'] }
		]);
	});

	it('reads only the collection a month is missing', () => {
		expect(planCalendarRangeReads(loaded, calendarViewCoverage(new Date(2026, 8, 1), 'month', '2026-10-20'))).toEqual([
			{ rangeStart: '2026-09-01', rangeEnd: '2026-09-30', collections: ['availability'] }
		]);
	});

	it('shares one read over the missing days of collections whose gaps overlap', () => {
		expect(
			planCalendarRangeReads(loaded, {
				assignments: { rangeStart: '2026-11-01', rangeEnd: '2026-12-31' },
				events: { rangeStart: '2026-11-01', rangeEnd: '2027-01-31' }
			})
		).toEqual([{ rangeStart: '2026-11-01', rangeEnd: '2027-01-31', collections: ['assignments', 'events'] }]);
	});

	it('names each collection once when a gap bridges two shared reads', () => {
		const september = { rangeStart: '2026-09-01', rangeEnd: '2026-09-30' };
		const autumn = { rangeStart: '2026-08-01', rangeEnd: '2026-10-31' };
		expect(
			planCalendarRangeReads(
				{ availability: september, assignments: september },
				{ availability: autumn, assignments: autumn, events: autumn }
			)
		).toEqual([{ ...autumn, collections: ['availability', 'assignments', 'events'] }]);
	});

	it('reads only the collections a need names', () => {
		expect(
			planCalendarRangeReads(loaded, { availability: { rangeStart: '2026-12-10', rangeEnd: '2026-12-12' } })
		).toEqual([{ rangeStart: '2026-12-10', rangeEnd: '2026-12-12', collections: ['availability'] }]);
	});
});

describe('getCalendarRangeGaps', () => {
	const loaded: CalendarBufferedRange = { rangeStart: '2026-03-01', rangeEnd: '2026-05-31' };

	it('returns nothing for a request inside the loaded span', () => {
		expect(getCalendarRangeGaps(loaded, { rangeStart: '2026-04-01', rangeEnd: '2026-04-30' })).toEqual([]);
	});

	it('returns only the overlapping request tail that is not loaded', () => {
		expect(getCalendarRangeGaps(loaded, { rangeStart: '2026-04-15', rangeEnd: '2026-06-20' })).toEqual([
			{ rangeStart: '2026-06-01', rangeEnd: '2026-06-20' }
		]);
	});

	it('returns both uncovered edges of a request wider than the loaded span', () => {
		expect(
			getCalendarRangeGaps(
				{ rangeStart: '2026-04-01', rangeEnd: '2026-04-30' },
				{ rangeStart: '2026-03-01', rangeEnd: '2026-05-31' }
			)
		).toEqual([
			{ rangeStart: '2026-03-01', rangeEnd: '2026-03-31' },
			{ rangeStart: '2026-05-01', rangeEnd: '2026-05-31' }
		]);
	});

	it('returns only the far request after a two-year jump, not the unread years between', () => {
		const jumped = calendarViewCoverage(new Date(2028, 3, 1), 'month', '2026-04-10').assignments;

		expect(
			getCalendarRangeGaps(initialCalendarCoverage(new Date(2026, 3, 10), '2026-04-10').assignments, jumped)
		).toEqual([{ rangeStart: '2028-04-01', rangeEnd: '2028-04-30' }]);
	});
});

describe('extendLoadedRange', () => {
	const loaded: CalendarBufferedRange = { rangeStart: '2026-03-01', rangeEnd: '2026-04-30' };

	it('starts from the read when nothing is loaded', () => {
		expect(extendLoadedRange(null, loaded)).toEqual({ rangeStart: '2026-03-01', rangeEnd: '2026-04-30' });
	});

	it('forms the union with an overlapping read', () => {
		expect(extendLoadedRange(loaded, { rangeStart: '2026-04-15', rangeEnd: '2026-06-30' })).toEqual({
			rangeStart: '2026-03-01',
			rangeEnd: '2026-06-30'
		});
	});

	it('forms the union with a read that starts the day after the loaded end', () => {
		expect(extendLoadedRange(loaded, { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' })).toEqual({
			rangeStart: '2026-03-01',
			rangeEnd: '2026-05-31'
		});
	});

	it('replaces the loaded span with a read separated from it by one unread day', () => {
		expect(extendLoadedRange(loaded, { rangeStart: '2026-01-01', rangeEnd: '2026-02-27' })).toEqual({
			rangeStart: '2026-01-01',
			rangeEnd: '2026-02-27'
		});
	});
});

describe('chunkCalendarReadRange', () => {
	it('keeps a 366-day span as one read', () => {
		expect(chunkCalendarReadRange({ rangeStart: '2026-01-01', rangeEnd: '2027-01-01' })).toEqual([
			{ rangeStart: '2026-01-01', rangeEnd: '2027-01-01' }
		]);
	});

	it('splits a 367-day span into a full read and its last day', () => {
		expect(chunkCalendarReadRange({ rangeStart: '2026-01-01', rangeEnd: '2027-01-02' })).toEqual([
			{ rangeStart: '2026-01-01', rangeEnd: '2027-01-01' },
			{ rangeStart: '2027-01-02', rangeEnd: '2027-01-02' }
		]);
	});

	it('splits an 800-day span into adjacent reads of at most 366 days', () => {
		expect(chunkCalendarReadRange({ rangeStart: '2026-01-01', rangeEnd: '2028-03-10' })).toEqual([
			{ rangeStart: '2026-01-01', rangeEnd: '2027-01-01' },
			{ rangeStart: '2027-01-02', rangeEnd: '2028-01-02' },
			{ rangeStart: '2028-01-03', rangeEnd: '2028-03-10' }
		]);
	});
});

describe('calendarPeriod', () => {
	it('names one month in Month and three months across a year boundary in 3-Month', () => {
		expect(calendarPeriod(new Date(2026, 10, 18), 'month').title).toBe('November 2026');
		expect(calendarPeriod(new Date(2026, 10, 18), '3-month').title).toBe('November 2026 – January 2027');
	});

	it('steps one month in Month and three in 3-Month, landing on the first of the month', () => {
		const anchor = new Date(2026, 11, 31);
		expect(formatDate(shiftCalendarPeriod(anchor, 'month', 1))).toBe('2027-01-01');
		expect(formatDate(shiftCalendarPeriod(anchor, 'month', -1))).toBe('2026-11-01');
		expect(formatDate(shiftCalendarPeriod(anchor, '3-month', 1))).toBe('2027-03-01');
		expect(formatDate(shiftCalendarPeriod(new Date(2027, 0, 15), '3-month', -1))).toBe('2026-10-01');
	});
});

describe('week periods', () => {
	it.each(['agenda', 'week'] as const)('names the Monday-start week of any day in %s', (view) => {
		const period = calendarPeriod(new Date(2026, 10, 11), view);

		expect(period.title).toBe('9–15 Nov 2026');
		expect(formatDate(period.start)).toBe('2026-11-09');
		expect([period.previousLabel, period.nextLabel]).toEqual(['Previous week', 'Next week']);
	});

	it('names a week across a month end and across a year end', () => {
		expect(calendarPeriod(new Date(2026, 9, 28), 'week').title).toBe('26 Oct – 1 Nov 2026');
		expect(calendarPeriod(new Date(2026, 10, 2), 'week').title).toBe('2–8 Nov 2026');
		expect(calendarPeriod(new Date(2026, 11, 31), 'week').title).toBe('28 Dec 2026 – 3 Jan 2027');
	});

	it('steps seven days from the anchor in either direction, across a month end', () => {
		const anchor = new Date(2026, 9, 29);
		expect(formatDate(shiftCalendarPeriod(anchor, 'week', 1))).toBe('2026-11-05');
		expect(formatDate(shiftCalendarPeriod(anchor, 'agenda', -1))).toBe('2026-10-22');
	});

	it('lists Monday to Sunday of the anchor week, with a Sunday anchor belonging to the week before it', () => {
		expect(weekDates(new Date(2026, 10, 15)).map(formatDate)).toEqual([
			'2026-11-09',
			'2026-11-10',
			'2026-11-11',
			'2026-11-12',
			'2026-11-13',
			'2026-11-14',
			'2026-11-15'
		]);
		expect(formatDate(weekDates(new Date(2026, 10, 16))[0])).toBe('2026-11-16');
	});

	it('covers the whole focus month with the anchor week, so exporting that month from a week is complete', () => {
		expect(calendarViewCoverage(new Date(2026, 10, 18), 'week', '2026-11-18')).toEqual({
			availability: { rangeStart: '2026-11-01', rangeEnd: '2026-11-30' },
			assignments: { rangeStart: '2026-11-01', rangeEnd: '2026-11-30' }
		});
		expect(calendarViewCoverage(new Date(2026, 10, 1), 'agenda', '2026-10-20')).toEqual({
			availability: { rangeStart: '2026-10-20', rangeEnd: '2026-11-30' },
			assignments: { rangeStart: '2026-10-26', rangeEnd: '2026-11-30' }
		});
	});

	it('reads the whole focus month of a week outside the loaded months', () => {
		const november = calendarViewCoverage(new Date(2026, 10, 1), 'month', '2026-11-10');

		expect(planCalendarRangeReads(november, calendarViewCoverage(new Date(2026, 11, 9), 'week', '2026-11-10'))).toEqual(
			[{ rangeStart: '2026-12-01', rangeEnd: '2026-12-31', collections: ['availability', 'assignments'] }]
		);
	});

	it('needs no read for a week inside the loaded month', () => {
		const month = calendarViewCoverage(new Date(2026, 10, 1), 'month', '2026-11-10');

		expect(planCalendarRangeReads(month, calendarViewCoverage(new Date(2026, 10, 18), 'week', '2026-11-10'))).toEqual(
			[]
		);
	});

	it('reads only the missing days of a week that straddles into the month before the loaded one', () => {
		const month = calendarViewCoverage(new Date(2026, 10, 1), 'month', '2026-11-10');

		expect(planCalendarRangeReads(month, calendarViewCoverage(new Date(2026, 10, 3), 'week', '2026-11-10'))).toEqual(
			[]
		);
		expect(planCalendarRangeReads(month, calendarViewCoverage(new Date(2026, 10, 1), 'agenda', '2026-11-10'))).toEqual([
			{ rangeStart: '2026-10-26', rangeEnd: '2026-10-31', collections: ['availability', 'assignments'] }
		]);
	});
});

describe('longRangeDates', () => {
	it('lists every day of three months from the anchor month, across a year end', () => {
		const dates = longRangeDates(new Date(2026, 10, 18));

		expect(formatDate(dates[0])).toBe('2026-11-01');
		expect(formatDate(dates.at(-1)!)).toBe('2027-01-31');
		expect(dates).toHaveLength(30 + 31 + 31);
	});
});

describe('planCalendarRangeReads for Events', () => {
	it('shares one read with the days the view still needs', () => {
		const range = { rangeStart: '2026-06-01', rangeEnd: '2026-06-30' };

		expect(planCalendarRangeReads({}, { availability: range, assignments: range, events: range })).toEqual([
			{ ...range, collections: ['availability', 'assignments', 'events'] }
		]);
	});

	it('reads Events alone where the bootstrap already holds the days', () => {
		const range = { rangeStart: '2026-06-01', rangeEnd: '2026-06-30' };

		expect(
			planCalendarRangeReads(
				{ availability: range, assignments: range },
				{ ...{ availability: range, assignments: range }, events: range }
			)
		).toEqual([{ ...range, collections: ['events'] }]);
	});
});
