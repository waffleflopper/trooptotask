import { describe, expect, it } from 'vitest';
import type { Personnel } from './personnel.types';
import { planPersonnelFieldChange } from './personnelFieldChange';

const person = (id: string, overrides: Partial<Personnel> = {}): Personnel => ({
	id,
	rank: 'SGT',
	lastName: id,
	firstName: 'Pat',
	mos: '68W',
	clinicRole: 'Medic',
	ets: null,
	groupId: null,
	groupName: '',
	...overrides
});

describe('planPersonnelFieldChange', () => {
	it('lists only the People whose value differs, with their current value, and counts the rest as already set', () => {
		const people = [person('a'), person('b', { rank: 'SSG' }), person('c', { rank: 'SPC' })];

		const plan = planPersonnelFieldChange(people, { field: 'rank', value: 'SSG' });

		expect(plan.changing.map(({ person: changing, from }) => [changing.id, from])).toEqual([
			['a', 'SGT'],
			['c', 'SPC']
		]);
		expect(plan.alreadySet).toBe(1);
	});

	it('treats a missing ETS as different from a date and the same date as already set', () => {
		const people = [person('a'), person('b', { ets: '2027-03-04' })];

		const plan = planPersonnelFieldChange(people, { field: 'ets', value: '2027-03-04' });

		expect(plan.changing.map(({ person: changing, from }) => [changing.id, from])).toEqual([['a', '']]);
		expect(plan.alreadySet).toBe(1);
	});
});
