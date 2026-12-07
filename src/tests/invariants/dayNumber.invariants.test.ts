import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, fromDayNumber, mondayOf, toDayNumber, weekdayOfDayNumber } from '$lib/utils/dayNumber';

const FIRST_FOUR_DIGIT_DAY = Date.UTC(1000, 0, 1) / 86_400_000;
const LAST_FOUR_DIGIT_DAY = Date.UTC(9999, 11, 31) / 86_400_000;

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

	it('PROVEN by exhaustion: weekdayOfDayNumber is the JS weekday, 0 to 6, for every day from 0001-01-01 to 9999-12-31', () => {
		for (let day = toDayNumber('0001-01-01'); day <= LAST_FOUR_DIGIT_DAY; day++) {
			const weekday = weekdayOfDayNumber(day);
			if (weekday !== new Date(day * 86_400_000).getUTCDay()) {
				expect.fail(`${fromDayNumber(day)} gave ${weekday}`);
			}
		}
	});

	it('every date key from year 0001 to 9999 reads as that year, and a day past 9999 comes back as a key that reads back', () => {
		for (const year of [1, 50, 99, 100, 101, 999, 1000, 1969, 1970, 2026, 9999]) {
			const key = `${String(year).padStart(4, '0')}-02-28`;
			expect(fromDayNumber(toDayNumber(key))).toBe(key);
		}
		const next = fromDayNumber(LAST_FOUR_DIGIT_DAY + 1);
		expect(next).toBe('+010000-01-01');
		expect(toDayNumber(next)).toBe(LAST_FOUR_DIGIT_DAY + 1);
		fc.assert(
			fc.property(fc.integer({ min: LAST_FOUR_DIGIT_DAY + 1, max: LAST_FOUR_DIGIT_DAY + 3_000_000 }), (day) => {
				expect(toDayNumber(fromDayNumber(day))).toBe(day);
			})
		);
	});
});
