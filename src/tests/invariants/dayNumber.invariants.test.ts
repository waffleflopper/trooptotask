import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, fromDayNumber, mondayOf, toDayNumber, weekdayOfDayNumber } from '$lib/utils/dayNumber';

const FIRST_DAY = toDayNumber('2023-01-01');
const LAST_DAY = toDayNumber('2070-12-31');

const dateKey = fc.integer({ min: FIRST_DAY, max: LAST_DAY }).map((day) => fromDayNumber(day));

describe('dayNumber invariants', () => {
	it('PROVEN by exhaustion: every date key from 2023 to 2070 round-trips and stays in calendar order', () => {
		let previous = '';
		for (let day = FIRST_DAY; day <= LAST_DAY; day++) {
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

	it('PROVEN by exhaustion: weekdayOfDayNumber is the JS weekday for every day from 2023 to 2070', () => {
		for (let day = FIRST_DAY; day <= LAST_DAY; day++) {
			const weekday = weekdayOfDayNumber(day);
			if (weekday !== new Date(day * 86_400_000).getUTCDay()) {
				expect.fail(`${fromDayNumber(day)} gave ${weekday}`);
			}
		}
	});
});
