import { describe, expect, it } from 'vitest';
import { buildGroupTree } from '$features/personnel/contracts';
import { filterSignInRosterPersonnel, matchesSignInRosterFilter, type SignInRosterFilter } from './signInRosterFilter';

const personnel = [
	{ id: 'alpha-medic', groupId: 'alpha', rank: 'SGT', mos: '68W', clinicRole: 'Medic' },
	{ id: 'bravo-driver', groupId: 'bravo', rank: 'SSG', mos: '68C', clinicRole: 'Driver' },
	{ id: 'other-group', groupId: 'charlie', rank: 'SGT', mos: '68W', clinicRole: 'Medic' },
	{ id: 'other-rank', groupId: 'alpha', rank: 'CPT', mos: '68W', clinicRole: 'Medic' },
	{ id: 'other-mos', groupId: 'alpha', rank: 'SGT', mos: '11B', clinicRole: 'Medic' },
	{ id: 'other-role', groupId: 'alpha', rank: 'SGT', mos: '68W', clinicRole: 'Cook' }
];

const tree = buildGroupTree([
	{ id: 'alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 },
	{ id: 'alpha-1', name: '1st Squad', sortOrder: 0, parentId: 'alpha', depth: 2 },
	{ id: 'alpha-1-a', name: 'Alpha Team', sortOrder: 0, parentId: 'alpha-1', depth: 3 },
	{ id: 'bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 },
	{ id: 'charlie', name: 'Charlie', sortOrder: 2, parentId: null, depth: 1 }
]);

describe('Sign-in roster audience filters', () => {
	it('requires every selected dimension and accepts either selected value within each dimension', () => {
		const filter: SignInRosterFilter = {
			groups: ['alpha', 'bravo'],
			ranks: ['SGT', 'SSG'],
			mos: ['68W', '68C'],
			roles: ['Medic', 'Driver']
		};

		expect(filterSignInRosterPersonnel(personnel, filter, tree).map((person) => person.id)).toEqual([
			'alpha-medic',
			'bravo-driver'
		]);
	});

	it('takes in everyone under a chosen Group', () => {
		const squad = { groupId: 'alpha-1', rank: 'SGT', mos: null, clinicRole: null };
		const team = { ...squad, groupId: 'alpha-1-a' };
		const bravo = { ...squad, groupId: 'bravo' };
		const filter = { groups: ['alpha'], ranks: [], mos: [], roles: [] };

		expect([squad, team, bravo].map((person) => matchesSignInRosterFilter(person, filter, tree))).toEqual([
			true,
			true,
			false
		]);
	});
});
