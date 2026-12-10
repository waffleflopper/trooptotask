import { describe, expect, it } from 'vitest';
import type { TrainingType } from '$features/training/training.types';
import { summarizeTrainingReadiness } from '$features/training/utils/trainingBriefing';

const TODAY = '2026-10-19';

describe('dashboard training readiness invariants', () => {
	describe('counterexamples', () => {
		it('the Training briefing calls an empty roster not applicable', () => {
			const briefing = summarizeTrainingReadiness({
				personnel: [],
				types: [trainingType('t1', 12, false)],
				records: [],
				asOf: TODAY,
				horizonDays: 30,
				goalPercent: 90
			});
			expect(briefing.today).toEqual({ ready: 0, applicable: 0, percent: null, band: 'none' });
		});
	});
});

function trainingType(id: string, months: number | null, optional: boolean): TrainingType {
	return {
		id,
		name: id,
		description: null,
		expirationMonths: months,
		warningDaysYellow: 60,
		warningDaysOrange: 30,
		appliesToRoles: [],
		appliesToMos: [],
		appliesToRanks: [],
		excludedRoles: [],
		excludedMos: [],
		excludedRanks: [],
		color: '#22c55e',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: optional,
		archivedAt: null
	};
}
