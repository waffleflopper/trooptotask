import { describe, it, expect } from 'vitest';
import { isTrainingApplicable } from './applicability';
import type { TrainingType } from '$features/training/training.types';
import type { Personnel } from '$features/personnel/contracts';

function makeType(overrides: Partial<TrainingType> = {}): TrainingType {
	return {
		archivedAt: null,
		id: 'type-1',
		name: 'Test Training',
		description: null,
		expirationMonths: 12,
		warningDaysYellow: 60,
		warningDaysOrange: 30,
		appliesToRoles: [],
		appliesToMos: [],
		appliesToRanks: [],
		excludedRoles: [],
		excludedMos: [],
		excludedRanks: [],
		color: '#6b7280',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: false,
		...overrides
	};
}

function makePerson(overrides: Partial<Personnel> = {}): Personnel {
	return {
		id: 'person-1',
		rank: 'SGT',
		lastName: 'Smith',
		firstName: 'John',
		mos: '11B',
		clinicRole: 'NCO',
		groupId: null,
		groupName: 'Unassigned',
		...overrides
	};
}

describe('isTrainingApplicable', () => {
	it('returns false when isOptional is true regardless of other settings', () => {
		const type = makeType({ isOptional: true });
		const person = makePerson();

		expect(isTrainingApplicable(type, person)).toBe(false);
	});

	it('returns true when all applies-to dimensions are empty (everyone)', () => {
		const type = makeType();
		const person = makePerson();

		expect(isTrainingApplicable(type, person)).toBe(true);
	});

	it('matches applies-to ranks against trimmed Personnel rank values', () => {
		const type = makeType({ appliesToRanks: ['SFC'] });
		const person = makePerson({ rank: ' SFC ' });

		expect(isTrainingApplicable(type, person)).toBe(true);
	});

	it('uses OR logic across dimensions — matches MOS even if role does not match', () => {
		const type = makeType({ appliesToRoles: ['Officer'], appliesToMos: ['11B'] });
		const person = makePerson({ clinicRole: 'NCO', mos: '11B' });

		expect(isTrainingApplicable(type, person)).toBe(true);
	});

	it('uses OR logic — no match in any dimension returns false', () => {
		const type = makeType({ appliesToRoles: ['Officer'], appliesToMos: ['68W'], appliesToRanks: ['CPT'] });
		const person = makePerson({ clinicRole: 'NCO', mos: '11B', rank: 'SGT' });

		expect(isTrainingApplicable(type, person)).toBe(false);
	});

	it('excludes by role even when applies-to matches', () => {
		const type = makeType({ appliesToRoles: ['NCO'], excludedRoles: ['NCO'] });
		const person = makePerson({ clinicRole: 'NCO' });

		expect(isTrainingApplicable(type, person)).toBe(false);
	});

	it('excludes from everyone when applies-to is empty', () => {
		const type = makeType({ excludedRoles: ['NCO'] });
		const person = makePerson({ clinicRole: 'NCO' });

		expect(isTrainingApplicable(type, person)).toBe(false);
	});

	it('requires the targeted medic while excluding an NCO with the same MOS', () => {
		const type = makeType({ appliesToMos: ['68W'], excludedRoles: ['NCO'] });
		const medic = makePerson({ id: 'able', clinicRole: 'Medic', mos: '68W' });
		const nco = makePerson({ id: 'unassigned', clinicRole: 'NCO', mos: '68W' });
		const otherMos = makePerson({ id: 'baker', clinicRole: 'NCO', mos: '11B' });

		expect(isTrainingApplicable(type, medic)).toBe(true);
		expect(isTrainingApplicable(type, nco)).toBe(false);
		expect(isTrainingApplicable(type, otherMos)).toBe(false);
	});
});
