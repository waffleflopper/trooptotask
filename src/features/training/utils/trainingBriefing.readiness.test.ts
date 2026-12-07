import { describe, expect, it } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { TrainingCompletionFacts, TrainingType } from '../training.types';
import { trainingMatrixGaps, type TrainingReadinessInput } from './trainingBriefing';

function person(id: string, mos = '68W'): Personnel {
	return {
		id,
		rank: 'SGT',
		firstName: 'Pat',
		lastName: id,
		mos,
		clinicRole: 'Medic',
		groupId: 'alpha',
		groupName: 'Alpha'
	};
}

function type(id: string, overrides: Partial<TrainingType> = {}): TrainingType {
	return {
		archivedAt: null,
		id,
		name: id,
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
		color: '#000000',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: false,
		...overrides
	};
}

function record(
	personnelId: string,
	trainingTypeId: string,
	expirationDate: string | null,
	completionDate: string | null = expirationDate
		? `${Number(expirationDate.slice(0, 4)) - 1}${expirationDate.slice(4)}`
		: '2026-01-01'
): TrainingCompletionFacts {
	return { personnelId, trainingTypeId, expirationDate, completionDate };
}

function fixture(): TrainingReadinessInput {
	return {
		personnel: [person('able'), person('baker', '11B'), person('cole')],
		types: [
			type('annual'),
			type('card', { expirationDateOnly: true, expirationMonths: null }),
			type('never', { expirationMonths: null }),
			type('exempt', { canBeExempted: true, exemptPersonnelIds: ['able', 'baker', 'cole'] }),
			type('targeted', { appliesToMos: ['68W'] }),
			type('optional', { isOptional: true })
		],
		records: [
			record('able', 'annual', '2026-10-28'),
			record('baker', 'annual', '2026-09-28'),
			record('cole', 'annual', '2026-10-29'),
			record('able', 'card', '2026-09-29', null),
			record('baker', 'card', '2026-10-29', null),
			record('able', 'never', null, null),
			record('cole', 'never', null),
			record('able', 'exempt', '2025-01-01'),
			record('cole', 'targeted', '2030-01-01'),
			record('able', 'optional', '2025-01-01'),
			record('baker', 'optional', '2026-10-01')
		],
		asOf: '2026-09-29',
		horizonDays: 30,
		goalPercent: 90
	};
}

describe('Training readiness', () => {
	it('returns per-column gaps for all columns, including optional types and zero-filled exemptions', () => {
		expect(trainingMatrixGaps(fixture())).toEqual({
			readiness: { ready: 7, applicable: 11, percent: 63, band: 'far' },
			byType: {
				annual: { notReady: 1, lapsing: 1 },
				card: { notReady: 1, lapsing: 1 },
				never: { notReady: 1, lapsing: 0 },
				exempt: { notReady: 0, lapsing: 0 },
				targeted: { notReady: 1, lapsing: 0 },
				optional: { notReady: 1, lapsing: 1 }
			}
		});
	});
});
