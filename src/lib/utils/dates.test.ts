import { describe, it, expect } from 'vitest';
import { localDateIn, startOfDayIn, startOfNextDayIn, isTimeZone, calendarDayDiff, isDateOnly } from './dates';

function withTimeZone(timeZone: string, run: () => void) {
	const originalTimezone = process.env.TZ;
	process.env.TZ = timeZone;
	try {
		run();
	} finally {
		if (originalTimezone === undefined) delete process.env.TZ;
		else process.env.TZ = originalTimezone;
	}
}

describe('localDateIn', () => {
	it('returns the calendar day in the named zone on either side of UTC midnight', () => {
		expect(localDateIn('America/New_York', new Date('2026-10-15T00:30:00Z'))).toBe('2026-10-14');
		expect(localDateIn('Asia/Seoul', new Date('2026-10-14T23:30:00Z'))).toBe('2026-10-15');
	});
});

describe('startOfDayIn and startOfNextDayIn', () => {
	const bounds = (zone: string, day: string) => [
		startOfDayIn(zone, day).toISOString(),
		startOfNextDayIn(zone, day).toISOString()
	];

	it('bound a day from local midnight to the next local midnight in the named zone', () => {
		expect(bounds('America/New_York', '2026-10-20')).toEqual(['2026-10-20T04:00:00.000Z', '2026-10-21T04:00:00.000Z']);
		expect(bounds('Asia/Seoul', '2026-10-31')).toEqual(['2026-10-30T15:00:00.000Z', '2026-10-31T15:00:00.000Z']);
		expect(bounds('UTC', '2026-12-31')).toEqual(['2026-12-31T00:00:00.000Z', '2027-01-01T00:00:00.000Z']);
	});

	it('use the offset in force on that day, so a day that changes the clock is 23 or 25 hours long', () => {
		expect(bounds('America/New_York', '2026-11-01')).toEqual(['2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z']);
		expect(bounds('America/New_York', '2026-03-08')).toEqual(['2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z']);
	});

	it('start the day at the first local time that exists when midnight is skipped', () => {
		expect(startOfDayIn('America/Asuncion', '2023-10-01').toISOString()).toBe('2023-10-01T04:00:00.000Z');
	});
});

describe('isTimeZone', () => {
	it.each(['America/New_York', 'Etc/GMT+5'])('accepts %s', (value) => {
		expect(isTimeZone(value)).toBe(true);
	});

	it.each(['Mars/Base', '', 'a'.repeat(65), 'America/New_York; Path=/', '+05:00', null, 42])('rejects %j', (value) => {
		expect(isTimeZone(value)).toBe(false);
	});
});

describe('calendarDayDiff', () => {
	it('counts whole calendar days across both daylight-saving changes', () => {
		withTimeZone('America/New_York', () => {
			expect(calendarDayDiff(new Date(2026, 2, 7, 23, 30), new Date(2026, 2, 9, 0, 15))).toBe(2);
			expect(calendarDayDiff(new Date(2026, 9, 31, 0, 30), new Date(2026, 10, 2, 23, 30))).toBe(2);
			expect(calendarDayDiff(new Date(2026, 10, 2), new Date(2026, 9, 31))).toBe(-2);
		});
	});
});

describe('isDateOnly', () => {
	it('accepts a leap day in a leap year', () => {
		expect(isDateOnly('2028-02-29')).toBe(true);
	});

	it.each([
		'2026-02-29',
		'1900-02-29',
		'2026-02-30',
		'2026-04-31',
		'2026-13-01',
		'2026-00-10',
		'2026-01-00',
		'0000-01-01',
		'0099-01-01',
		'0999-12-31',
		'2026-1-01',
		'2026-01-1',
		'2026-01-01T00:00:00Z',
		'2026-01-01 ',
		' 2026-01-01',
		'not-a-date',
		''
	])('rejects %j', (value) => {
		expect(isDateOnly(value)).toBe(false);
	});

	it.each([null, undefined, 20260101, new Date('2026-01-01')])('rejects the non-string %s', (value) => {
		expect(isDateOnly(value)).toBe(false);
	});
});
