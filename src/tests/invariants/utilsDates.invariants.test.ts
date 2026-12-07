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

const dayIn = (first: string, last: string) =>
	fc.integer({ min: toDayNumber(first), max: toDayNumber(last) }).map((day) => fromDayNumber(day));
const instant = fc.integer({ min: Date.UTC(1971, 0, 1), max: Date.UTC(2099, 11, 31) }).map((ms) => new Date(ms));

describe('date utility invariants', () => {
	it('PROVEN by exhaustion plus argument: isDateOnly accepts exactly the real calendar dates in years 1000..9999', () => {
		// dates.ts:115-118 uses the year only through `year < 1000` and the Gregorian leap test, which repeats every 400
		// years. One full cycle (1600..1999) with every month 00..13 and day 00..32 therefore covers every year from 1000 up.
		for (let year = 1600; year < 2000; year++) {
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

	it('startOfDayIn and startOfNextDayIn tile time: each day window holds only that local date and meets the next', () => {
		fc.assert(
			fc.property(fc.constantFrom(...ZONES), dayIn('1971-01-01', '2099-12-31'), (zone, day) => {
				const start = startOfDayIn(zone, day);
				const next = startOfNextDayIn(zone, day);
				expect(next.getTime()).toBe(startOfDayIn(zone, addDays(day, 1)).getTime());
				expect(localDateIn(zone, start)).toBe(day);
				expect(localDateIn(zone, new Date(next.getTime() - 1))).toBe(day);
				expect(localDateIn(zone, new Date(start.getTime() - 1))).toBe(addDays(day, -1));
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

	it('PROVEN by exhaustion over every day 2000..2100 and 1..12, 24, 36, 60 or 84 months: retentionCutoff is N calendar months back, clamped to month end', () => {
		// The time of day is copied field by field (retentionCutoff.ts:21-24) and the day is clamped first, so no field can
		// carry; checking one time of day per date suffices. Monotonicity follows from the clamped day being non-decreasing.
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

	describe('counterexamples', () => {
		it('parseDate of a day a zone skipped returns the next day, so formatDate does not round-trip (Apia, 2011-12-30)', () => {
			inZone('Pacific/Apia', () => {
				expect(formatDate(parseDate('2011-12-30'))).toBe('2011-12-31');
			});
		});
	});
});
