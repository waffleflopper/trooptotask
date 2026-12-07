import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	calendarDayDiff,
	formatDate,
	isDateOnly,
	isTimeZone,
	localDateIn,
	parseDate,
	startOfDayIn,
	startOfNextDayIn
} from '$lib/utils/dates';
import { addDays, daysBetween, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import { dateOnlySchema } from '$lib/utils/inputSchemas';
import {
	CLEANUP_RUN_HOUR_UTC,
	nextCleanupRun,
	nominalRetentionDeletionRun,
	retentionCutoff
} from '$lib/utils/retentionCutoff';

const DAY_MS = 86_400_000;
const GREGORIAN_CYCLE_FIRST_YEAR = 1600;
const GREGORIAN_CYCLE_YEARS = 400;
const ZONES = Intl.supportedValuesOf('timeZone');
const DST_ZONES = [
	'UTC',
	'America/New_York',
	'America/Los_Angeles',
	'Europe/London',
	'Europe/Berlin',
	'Australia/Lord_Howe',
	'Asia/Kathmandu',
	'Pacific/Chatham'
];
const MIDNIGHT_DST_ZONES = ['Africa/Cairo', 'America/Havana', 'America/Santiago', 'Asia/Beirut', 'America/Asuncion'];

function inZone<T>(timeZone: string, run: () => T): T {
	const previous = process.env.TZ;
	process.env.TZ = timeZone;
	try {
		return run();
	} finally {
		if (previous === undefined) delete process.env.TZ;
		else process.env.TZ = previous;
	}
}

const SCAN_STEP_MS = 900_000;
const MAX_LOCAL_OFFSET_MS = 14 * 3_600_000;
const MIN_LOCAL_OFFSET_MS = 12 * 3_600_000;

function localDateExists(timeZone: string, day: string): boolean {
	const dayStart = toDayNumber(day) * DAY_MS;
	for (let at = dayStart - MAX_LOCAL_OFFSET_MS; at < dayStart + DAY_MS + MIN_LOCAL_OFFSET_MS; at += SCAN_STEP_MS) {
		if (localDateIn(timeZone, new Date(at)) === day) return true;
	}
	return false;
}

const instant = fc.integer({ min: Date.UTC(1971, 0, 1), max: Date.UTC(2099, 11, 31) }).map((ms) => new Date(ms));

describe('date utility invariants', () => {
	it('PROVEN by exhaustion plus argument: isDateOnly accepts exactly the real calendar dates in years 1000..9999', () => {
		for (let year = GREGORIAN_CYCLE_FIRST_YEAR; year < GREGORIAN_CYCLE_FIRST_YEAR + GREGORIAN_CYCLE_YEARS; year++) {
			for (let month = 0; month <= 13; month++) {
				for (let day = 0; day <= 32; day++) {
					const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
					const date = new Date(Date.UTC(year, month - 1, day));
					const real = month >= 1 && month <= 12 && day >= 1 && date.getUTCDate() === day;
					if (isDateOnly(key) !== real) expect.fail(`${key}: isDateOnly said ${!real}`);
				}
			}
		}
		expect([isDateOnly('0999-12-31'), isDateOnly('1000-01-01'), isDateOnly('9999-12-31')]).toEqual([false, true, true]);
		fc.assert(
			fc.property(fc.string(), (value) => {
				if (isDateOnly(value)) expect(value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
				expect(dateOnlySchema.safeParse(value).success).toBe(isDateOnly(value));
			})
		);
	});

	it('PROVEN by exhaustion for 1900..2100 in eight zones: formatDate(parseDate(key)) returns the key', () => {
		for (const zone of [...DST_ZONES, ...MIDNIGHT_DST_ZONES]) {
			inZone(zone, () => {
				for (let day = toDayNumber('1900-01-01'); day <= toDayNumber('2100-12-31'); day++) {
					const key = fromDayNumber(day);
					if (formatDate(parseDate(key)) !== key) expect.fail(`${zone}: ${key} -> ${formatDate(parseDate(key))}`);
				}
			});
		}
	});

	it('calendarDayDiff counts calendar days between the local dates in any zone, across DST', () => {
		fc.assert(
			fc.property(fc.constantFrom(...DST_ZONES, ...MIDNIGHT_DST_ZONES), instant, instant, (zone, from, to) => {
				inZone(zone, () => {
					expect(calendarDayDiff(from, to)).toBe(daysBetween(formatDate(from), formatDate(to)));
				});
			})
		);
	});

	it('startOfDayIn and startOfNextDayIn tile time: each day window starts and ends on that local date and meets the next', () => {
		fc.assert(
			fc.property(fc.constantFrom(...ZONES), instant, (zone, at) => {
				const day = localDateIn(zone, at);
				const start = startOfDayIn(zone, day);
				const next = startOfNextDayIn(zone, day);
				expect(next.getTime()).toBe(startOfDayIn(zone, addDays(day, 1)).getTime());
				expect(localDateIn(zone, start)).toBe(day);
				expect(localDateIn(zone, new Date(next.getTime() - 1))).toBe(day);
				if (localDateExists(zone, addDays(day, -1))) {
					expect(localDateIn(zone, new Date(start.getTime() - 1))).toBe(addDays(day, -1));
				}
			}),
			{ numRuns: 60 }
		);
	});

	it('PROVEN by exhaustion over Node’s zone list: isTimeZone accepts every IANA zone, and anything it accepts is cookie-safe', () => {
		for (const zone of ZONES) {
			if (!isTimeZone(zone)) expect.fail(`${zone} rejected`);
		}
		fc.assert(
			fc.property(
				fc.oneof(
					fc.string(),
					fc.constantFrom(...ZONES).map((zone) => `${zone}; Path=/`)
				),
				(value) => {
					if (isTimeZone(value)) expect(value).toMatch(/^[A-Za-z0-9_+\-/]{1,64}$/);
				}
			)
		);
	});

	it('localDateIn always yields a valid date key', () => {
		fc.assert(
			fc.property(fc.constantFrom(...ZONES), instant, (zone, now) => {
				expect(isDateOnly(localDateIn(zone, now))).toBe(true);
			}),
			{ numRuns: 60 }
		);
	});

	it('PROVEN by exhaustion over every day 2000..2100 and 1..12, 24, 36, 60 or 84 months: retentionCutoff is N calendar months back, clamped to month end, same time of day, and never earlier than the previous day’s at that time of day', () => {
		for (const months of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 24, 36, 60, 84]) {
			let previous = '';
			for (let day = toDayNumber('2000-01-01'); day <= toDayNumber('2100-12-31'); day++) {
				const now = new Date(day * DAY_MS + 45_296_789);
				const cutoff = new Date(retentionCutoff(now, months));
				const monthIndex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();
				const monthLength = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
				const ok =
					monthIndex(now) - monthIndex(cutoff) === months &&
					cutoff.getUTCDate() === Math.min(now.getUTCDate(), monthLength) &&
					cutoff.getTime() % DAY_MS === 45_296_789 &&
					cutoff.toISOString() >= previous;
				if (!ok) expect.fail(`${now.toISOString()} - ${months} months -> ${cutoff.toISOString()}`);
				previous = cutoff.toISOString();
			}
		}
	});

	it('nominalRetentionDeletionRun names the first 05:00 UTC cleanup run at which the archived record is past its cutoff', () => {
		fc.assert(
			fc.property(instant, fc.integer({ min: 1, max: 84 }), (archived, months) => {
				const run = nominalRetentionDeletionRun(archived, months);
				const eligible = (at: Date) => archived.getTime() <= Date.parse(retentionCutoff(at, months));
				expect(run.getTime() % DAY_MS).toBe(CLEANUP_RUN_HOUR_UTC * 3_600_000);
				expect(eligible(run)).toBe(true);
				expect(eligible(new Date(run.getTime() - DAY_MS))).toBe(false);
			})
		);
	});

	it('nextCleanupRun is the next 05:00 UTC strictly after now and at most a day away', () => {
		fc.assert(
			fc.property(instant, (now) => {
				const run = nextCleanupRun(now);
				expect(run.getTime() % DAY_MS).toBe(CLEANUP_RUN_HOUR_UTC * 3_600_000);
				expect(run.getTime()).toBeGreaterThan(now.getTime());
				expect(run.getTime() - now.getTime()).toBeLessThanOrEqual(DAY_MS);
			})
		);
	});

	it('a local date no instant has (Apia 2011-12-30, Kiritimati 1994-12-31) starts at the first local time that exists, as an empty window', () => {
		const apiaJump = Date.UTC(2011, 11, 30, 10);
		expect(localDateExists('Pacific/Apia', '2011-12-30')).toBe(false);
		expect(localDateIn('Pacific/Apia', new Date(apiaJump - 1))).toBe('2011-12-29');
		expect(localDateIn('Pacific/Apia', new Date(apiaJump))).toBe('2011-12-31');
		expect(startOfDayIn('Pacific/Apia', '2011-12-30').getTime()).toBe(apiaJump);
		expect(startOfNextDayIn('Pacific/Apia', '2011-12-29').getTime()).toBe(apiaJump);
		expect(startOfNextDayIn('Pacific/Apia', '2011-12-30').getTime()).toBe(
			startOfDayIn('Pacific/Apia', '2011-12-31').getTime()
		);
		expect(localDateExists('Pacific/Kiritimati', '1994-12-31')).toBe(false);
		expect(startOfDayIn('Pacific/Kiritimati', '1994-12-31').getTime()).toBe(Date.UTC(1994, 11, 31, 10));
		expect(startOfDayIn('Pacific/Kiritimati', '1995-01-01').getTime()).toBe(Date.UTC(1994, 11, 31, 10));
		expect(startOfNextDayIn('Pacific/Kiritimati', '1994-12-31').getTime()).toBe(
			startOfDayIn('Pacific/Kiritimati', '1994-12-31').getTime()
		);
	});

	describe('counterexamples', () => {
		it('D-TILE-2: a backward shift past midnight puts the previous date inside the window (Antarctica/Casey, 2010-03-05)', () => {
			const start = startOfDayIn('Antarctica/Casey', '2010-03-05');
			const next = startOfNextDayIn('Antarctica/Casey', '2010-03-05');
			const inside = new Date('2010-03-04T15:30:00.000Z');
			expect(start.toISOString()).toBe('2010-03-04T13:00:00.000Z');
			expect(next.toISOString()).toBe('2010-03-05T16:00:00.000Z');
			expect(start < inside && inside < next).toBe(true);
			expect(localDateIn('Antarctica/Casey', inside)).toBe('2010-03-04');
		});

		it('D-RET-4: across times of day retentionCutoff can step back as now advances (N=1, 2026-03-30T23:00Z then 2026-03-31T00:00Z)', () => {
			const earlier = retentionCutoff(new Date('2026-03-30T23:00:00.000Z'), 1);
			const later = retentionCutoff(new Date('2026-03-31T00:00:00.000Z'), 1);
			expect(earlier).toBe('2026-02-28T23:00:00.000Z');
			expect(later).toBe('2026-02-28T00:00:00.000Z');
		});

		it('parseDate of a day a zone skipped returns the next day, so formatDate does not round-trip (Apia, 2011-12-30)', () => {
			inZone('Pacific/Apia', () => {
				expect(formatDate(parseDate('2011-12-30'))).toBe('2011-12-31');
			});
		});
	});
});
