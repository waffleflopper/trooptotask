import { resetLocalTimeZone } from '@internationalized/date';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { localDateIn } from '$lib/utils/dates';
import { addDays, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import { rosterCreatedRange } from '$features/sign-in-rosters/rosterCreatedRange';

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
function inZone<T>(timeZone: string, run: () => T): T {
	const previous = process.env.TZ;
	process.env.TZ = timeZone;
	resetLocalTimeZone();
	try {
		return run();
	} finally {
		if (previous === undefined) delete process.env.TZ;
		else process.env.TZ = previous;
		resetLocalTimeZone();
	}
}

function expectFirstInstantOf(zone: string, day: string, instant: string) {
	const at = Date.parse(instant);
	expect(localDateIn(zone, new Date(at))).toBe(day);
	expect(localDateIn(zone, new Date(at - 1))).toBe(addDays(day, -1));
}

const dayIn = (first: string, last: string) =>
	fc.integer({ min: toDayNumber(first), max: toDayNumber(last) }).map((day) => fromDayNumber(day));

describe('roster created-range invariants', () => {
	it('rosterCreatedRange windows start at local midnight and tile day to day in zones whose DST does not skip midnight', () => {
		fc.assert(
			fc.property(fc.constantFrom(...DST_ZONES), dayIn('1990-01-01', '2060-12-31'), (zone, day) => {
				inZone(zone, () => {
					const range = rosterCreatedRange(day, day);
					expectFirstInstantOf(zone, day, range.createdFrom!);
					expectFirstInstantOf(zone, addDays(day, 1), range.createdBefore!);
					expect(range.createdBefore).toBe(rosterCreatedRange(addDays(day, 1), '').createdFrom);
				});
			}),
			{ numRuns: 60 }
		);
	});

	describe('counterexamples', () => {
		it('rosterCreatedRange overlaps the next day by an hour when DST skips midnight (Cairo, 2024-04-26)', () => {
			inZone('Africa/Cairo', () => {
				expect(rosterCreatedRange('2024-04-26', '2024-04-26').createdBefore).toBe('2024-04-26T22:00:00.000Z');
				expect(rosterCreatedRange('2024-04-27', '').createdFrom).toBe('2024-04-26T21:00:00.000Z');
			});
		});
	});
});
