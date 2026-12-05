import { describe, expect, it } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { SavedRatingSchemeEntry } from '../contracts';
import { loadPersonnelActiveEvaluation } from './personnelActiveEvaluation.server';

const person = { id: 'okafor' } as Personnel;

function entry(overrides: Partial<SavedRatingSchemeEntry>): SavedRatingSchemeEntry {
	return {
		id: 'eval-1',
		organization_id: 'org-1',
		ratedPersonId: person.id,
		evalType: 'NCOER',
		raterPersonId: null,
		raterName: null,
		seniorRaterPersonId: null,
		seniorRaterName: null,
		intermediateRaterPersonId: null,
		intermediateRaterName: null,
		reviewerPersonId: null,
		reviewerName: null,
		ratingPeriodStart: '2025-12-01',
		ratingPeriodEnd: '2026-11-30',
		notes: null,
		reportType: 'AN',
		workflowStatus: 'drafting',
		archivedAt: null,
		created_at: '2025-12-01T00:00:00Z',
		updated_at: '2025-12-01T00:00:00Z',
		...overrides
	};
}

describe('loadPersonnelActiveEvaluation', () => {
	it('reads the newest noncompleted entry with evaluator names, thru-date timing and phase', async () => {
		const evaluation = await loadPersonnelActiveEvaluation({
			ratingScheme: {
				listPersonReadiness: async () => [
					entry({ id: 'done', workflowStatus: 'completed', ratingPeriodEnd: '2027-01-01' }),
					entry({
						raterPersonId: 'alvarez',
						seniorRaterPersonId: 'whitaker',
						reviewerName: 'MAJ Chen (external)',
						intermediateRaterPersonId: 'hidden'
					}),
					entry({ id: 'older', ratingPeriodEnd: '2025-11-30' })
				]
			},
			asOf: '2026-10-06',
			loadAuthorizedPerson: async () => person,
			findPersonNames: async () =>
				new Map([
					['alvarez', 'SSG Alvarez'],
					['whitaker', 'SFC Whitaker']
				])
		});

		expect(evaluation).toEqual({
			entryId: 'eval-1',
			evalType: 'NCOER',
			reportType: 'AN',
			reportTypeLabel: 'Annual',
			periodStart: '2025-12-01',
			periodEnd: '2026-11-30',
			daysUntilThru: 55,
			dueStatus: 'due-60',
			workflowStatus: 'drafting',
			phase: { step: 1, label: 'Drafting' },
			rater: 'SSG Alvarez',
			seniorRater: 'SFC Whitaker',
			intermediateRater: 'Unknown',
			reviewer: 'MAJ Chen (external)'
		});
	});

	it('skips an entry taken off the rating scheme and reads the next open one', async () => {
		const evaluation = await loadPersonnelActiveEvaluation({
			ratingScheme: {
				listPersonReadiness: async () => [
					entry({ id: 'archived-open', archivedAt: '2026-05-01T00:00:00Z', ratingPeriodEnd: '2027-01-01' }),
					entry({ id: 'listed', ratingPeriodEnd: '2026-11-30' })
				]
			},
			asOf: '2026-10-06',
			loadAuthorizedPerson: async () => person,
			findPersonNames: async () => new Map()
		});

		expect(evaluation?.entryId).toBe('listed');
	});

	it('resolves to null when every entry is completed', async () => {
		const evaluation = await loadPersonnelActiveEvaluation({
			ratingScheme: { listPersonReadiness: async () => [entry({ workflowStatus: 'completed' })] },
			asOf: '2026-10-06',
			loadAuthorizedPerson: async () => person,
			findPersonNames: async () => new Map()
		});

		expect(evaluation).toBeNull();
	});
});
