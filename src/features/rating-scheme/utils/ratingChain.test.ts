import { describe, expect, it } from 'vitest';
import type { PersonnelLookup } from '$features/personnel/contracts';
import type { RatingSchemeEntry } from '../rating-scheme.types';
import { ratingChainWarnings } from './ratingChain';

const person = (id: string, rank: string, lastName: string): PersonnelLookup => ({
	id,
	rank,
	lastName,
	firstName: 'Pat'
});
const people = [person('a', 'SGT', 'Smith'), person('b', 'SSG', 'Jones'), person('c', 'CIV', 'Doe')];

function entry(id: string, ratedPersonId: string, overrides: Partial<RatingSchemeEntry> = {}): RatingSchemeEntry {
	return {
		id,
		ratedPersonId,
		evalType: 'NCOER',
		raterPersonId: null,
		raterName: null,
		seniorRaterPersonId: null,
		seniorRaterName: null,
		intermediateRaterPersonId: null,
		intermediateRaterName: null,
		reviewerPersonId: null,
		reviewerName: null,
		ratingPeriodStart: '2026-01-01',
		ratingPeriodEnd: '2026-12-31',
		notes: null,
		reportType: null,
		workflowStatus: null,
		archivedAt: null,
		...overrides
	};
}

describe('ratingChainWarnings', () => {
	it('warns on each entry in a loop and on a rater who is lower than the rated person', () => {
		const warnings = ratingChainWarnings(
			[entry('e1', 'a', { raterPersonId: 'b' }), entry('e2', 'b', { seniorRaterPersonId: 'a' })],
			people
		);

		expect(warnings.get('e1')).toEqual(['Rating loop: SSG Jones rates SGT Smith and SGT Smith rates SSG Jones.']);
		expect(warnings.get('e2')).toEqual([
			'Rating loop: SGT Smith rates SSG Jones and SSG Jones rates SGT Smith.',
			'SGT Smith cannot rate SSG Jones, who outranks them.'
		]);
	});

	it('stays silent for an equal grade, a civilian, a typed name, a missing person and an archived entry', () => {
		const warnings = ratingChainWarnings(
			[
				entry('e1', 'a', { raterPersonId: 'a', seniorRaterPersonId: 'c', reviewerName: 'COL Smith' }),
				entry('e2', 'c', { raterPersonId: 'b' }),
				entry('e3', 'b', { raterPersonId: 'gone' }),
				entry('e4', 'b', { raterPersonId: 'a', archivedAt: '2026-02-01T00:00:00Z' })
			],
			people
		);

		expect(warnings.size).toBe(0);
	});
});
