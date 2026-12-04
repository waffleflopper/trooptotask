import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rosterPeople, rulePicks } from './da6-fixtures.mjs';

test('the highest number pulls it, ties go higher on the form, away holds and other duty runs', () => {
	const picks = rulePicks({
		size: 3,
		days: 5,
		dutyDay: (day) => day !== 3,
		away: (slot, day) => slot === 1 && day === 1,
		otherDuty: (slot, day) => slot === 2 && day === 2
	});

	assert.deepEqual(picks, [0, 2, 0, null, 1]);
});

test('a larger roster adds numbered Recruits after the eight named People', () => {
	const roster = rosterPeople(60);

	assert.equal(roster.length, 60);
	assert.deepEqual(roster[0], ['SGT', 'Grant']);
	assert.deepEqual(roster[8], ['SGT', 'Recruit01']);
	assert.deepEqual(roster[59], ['PV2', 'Recruit52']);
	assert.throws(() => rosterPeople(7), /8 to 80/);
});
