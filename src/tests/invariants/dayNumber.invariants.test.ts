import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, fromDayNumber, mondayOf, toDayNumber, weekdayOfDayNumber } from '$lib/utils/dayNumber';

const FIRST_FOUR_DIGIT_DAY = Date.UTC(1000, 0, 1) / 86_400_000;
const LAST_FOUR_DIGIT_DAY = Date.UTC(9999, 11, 31) / 86_400_000;
const ISO_WEEKDAY_OF_JS_DAY = (jsDay: number) => (jsDay + 6) % 7;

const dateKey = fc.integer({ min: FIRST_FOUR_DIGIT_DAY, max: LAST_FOUR_DIGIT_DAY }).map((day) => fromDayNumber(day));

describe('dayNumber invariants', () => {
	it('PROVEN by exhaustion: every four-digit-year date key round-trips and stays in calendar order', () => {
		expect([fromDayNumber(FIRST_FOUR_DIGIT_DAY), fromDayNumber(LAST_FOUR_DIGIT_DAY)]).toEqual([
			'1000-01-01',
			'9999-12-31'
		]);
		let previous = '';
		for (let day = FIRST_FOUR_DIGIT_DAY; day <= LAST_FOUR_DIGIT_DAY; day++) {
			const key = fromDayNumber(day);
			if (toDayNumber(key) !== day || key <= previous) {
				expect.fail(`day ${day} -> ${key} broke round-trip or order after ${previous}`);
			}
			previous = key;
		}
	});

	it('addDays and daysBetween are inverse for every pair of date keys', () => {
		fc.assert(
			fc.property(dateKey, dateKey, (from, to) => {
				expect(addDays(from, daysBetween(from, to))).toBe(to);
			})
		);
	});

	it('mondayOf returns a Monday no later than the key and at most six days before it', () => {
		fc.assert(
			fc.property(dateKey, (key) => {
				const monday = mondayOf(key);
				expect(new Date(`${monday}T00:00:00Z`).getUTCDay()).toBe(1);
				expect(daysBetween(monday, key)).toBeGreaterThanOrEqual(0);
				expect(daysBetween(monday, key)).toBeLessThanOrEqual(6);
			})
		);
	});

	it('weekdayOfDayNumber agrees with the JS calendar for every day on or after 1970-01-01', () => {
		fc.assert(
			fc.property(fc.integer({ min: 0, max: LAST_FOUR_DIGIT_DAY }), (day) => {
				const jsDay = new Date(day * 86_400_000).getUTCDay();
				expect(weekdayOfDayNumber(day)).toBe(jsDay);
				expect(ISO_WEEKDAY_OF_JS_DAY(jsDay)).toBeGreaterThanOrEqual(0);
			})
		);
	});

	describe('counterexamples', () => {
		it('weekdayOfDayNumber is negative before 1969-12-27, so it is not a 0..6 weekday index', () => {
			expect(weekdayOfDayNumber(toDayNumber('1969-12-27'))).toBe(-1);
			expect(new Date('1969-12-27T00:00:00Z').getUTCDay()).toBe(6);
		});

		it('toDayNumber maps two-digit years into the 1900s, so year 0050 reads as 1950', () => {
			expect(fromDayNumber(toDayNumber('0050-01-01'))).toBe('1950-01-01');
		});

		it('fromDayNumber of a five-digit year returns a malformed key that does not round-trip', () => {
			const key = fromDayNumber(LAST_FOUR_DIGIT_DAY + 1);
			expect(key).toBe('+010000-01');
			expect(Number.isNaN(toDayNumber(key))).toBe(true);
		});
	});
});
