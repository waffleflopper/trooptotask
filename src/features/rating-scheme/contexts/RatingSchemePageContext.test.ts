import type { PersonnelLookup } from '$features/personnel/contracts';
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RatingSchemeEntry } from '$features/rating-scheme/rating-scheme.types';
import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
import { RatingSchemePageContext, type RatingSchemePageData } from './RatingSchemePageContext.svelte';

const entries: RatingSchemeEntry[] = [
	{
		id: 'overdue',
		ratedPersonId: 'p1',
		evalType: 'NCOER',
		raterPersonId: null,
		raterName: null,
		seniorRaterPersonId: null,
		seniorRaterName: null,
		intermediateRaterPersonId: null,
		intermediateRaterName: null,
		reviewerPersonId: null,
		reviewerName: null,
		ratingPeriodStart: '2025-01-01',
		ratingPeriodEnd: '2025-12-31',
		notes: null,
		reportType: 'AN',
		workflowStatus: 'drafting',
		archivedAt: null
	},
	{
		id: 'due-30',
		ratedPersonId: 'p2',
		evalType: 'OER',
		raterPersonId: null,
		raterName: null,
		seniorRaterPersonId: null,
		seniorRaterName: null,
		intermediateRaterPersonId: null,
		intermediateRaterName: null,
		reviewerPersonId: null,
		reviewerName: null,
		ratingPeriodStart: '2026-04-01',
		ratingPeriodEnd: '2026-05-15',
		notes: null,
		reportType: 'AN',
		workflowStatus: 'with-rater',
		archivedAt: null
	},
	{
		id: 'completed',
		ratedPersonId: 'p3',
		evalType: 'WOER',
		raterPersonId: null,
		raterName: null,
		seniorRaterPersonId: null,
		seniorRaterName: null,
		intermediateRaterPersonId: null,
		intermediateRaterName: null,
		reviewerPersonId: null,
		reviewerName: null,
		ratingPeriodStart: '2026-01-01',
		ratingPeriodEnd: '2026-06-20',
		notes: null,
		reportType: 'AN',
		workflowStatus: 'completed',
		archivedAt: null
	}
];

function makeOrg(overrides: Partial<ClientAccessFacts> = {}) {
	return createClientAccess({ membershipRole: 'member', capabilityMap: createCapabilityMap('view'), ...overrides });
}

const personnel: PersonnelLookup[] = [
	{ id: 'p1', rank: 'SGT', firstName: 'Riley', lastName: 'Adams' },
	{ id: 'p2', rank: 'CPT', firstName: 'Alex', lastName: 'Baker' },
	{ id: 'p3', rank: 'CW2', firstName: 'Sam', lastName: 'Clark' },
	{ id: 'rater-1', rank: 'MAJ', firstName: 'Robin', lastName: 'Daniels' },
	{ id: 'intermediate-1', rank: 'LTC', firstName: 'Morgan', lastName: 'Evans' },
	{ id: 'reviewer-1', rank: 'COL', firstName: 'Jordan', lastName: 'Flores' }
];

function makeData(overrides: Partial<RatingSchemePageData> = {}): RatingSchemePageData {
	return {
		orgId: 'test-org',
		orgName: 'Test Org',
		ratingSchemeEntries: entries,
		personnelLookup: personnel,
		...overrides
	};
}

describe('RatingSchemePageContext', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('counts only overdue, 60-day, and 30-day stats for the page summary', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-05-14T12:00:00Z'));
		const ctx = new RatingSchemePageContext(makeData(), new ModalRegistry(), makeOrg(), entries);

		expect(ctx.ratingStats).toEqual({ overdue: 1, 'due-30': 1, 'due-60': 0 });
	});

	describe('rating scheme membership', () => {
		const withArchived = [
			entries[0],
			{ ...entries[1], archivedAt: '2026-05-01T00:00:00.000Z' },
			{ ...entries[2], archivedAt: '2026-05-01T00:00:00.000Z' }
		];

		it('keeps a completed entry on the scheme and lists archived entries only on request', () => {
			const ctx = new RatingSchemePageContext(makeData(), new ModalRegistry(), makeOrg(), [
				entries[2],
				withArchived[1]
			]);

			expect(ctx.filteredRatingEntries.map((entry) => entry.id)).toEqual(['completed']);
			ctx.ratingFilter = 'archived';
			expect(ctx.filteredRatingEntries.map((entry) => entry.id)).toEqual(['due-30']);
			ctx.ratingFilter = 'all';
			expect(ctx.filteredRatingEntries.map((entry) => entry.id)).toEqual(['completed', 'due-30']);
		});

		it('leaves archived entries out of the active count and the due stats', () => {
			vi.useFakeTimers();
			vi.setSystemTime(new Date('2026-05-14T12:00:00Z'));
			const ctx = new RatingSchemePageContext(makeData(), new ModalRegistry(), makeOrg(), withArchived);

			expect(ctx.activeEntryCount).toBe(1);
			expect(ctx.totalEntryCount).toBe(3);
			expect(ctx.ratingStats).toEqual({ overdue: 1, 'due-30': 0, 'due-60': 0 });
		});
	});

	it('uses Rating Scheme advisory policy decisions for page affordances', () => {
		const ctx = new RatingSchemePageContext(
			makeData(),
			new ModalRegistry(),
			makeOrg({
				capabilityMap: { ...createCapabilityMap('none'), ratingScheme: 'operate' }
			}),
			entries
		);

		expect(ctx.canViewRatingScheme).toBe(true);
		expect(ctx.showRatingSchemeWriteActions).toBe(true);
		expect(ctx.canUseRatingSchemeWriteActions).toBe(true);
	});

	it('does not expose Rating Scheme access through adjacent Personnel capability', () => {
		const ctx = new RatingSchemePageContext(
			makeData(),
			new ModalRegistry(),
			makeOrg({
				capabilityMap: { ...createCapabilityMap('none'), personnel: 'configure' }
			}),
			entries
		);

		expect(ctx.canViewRatingScheme).toBe(false);
		expect(ctx.showRatingSchemeWriteActions).toBe(false);
	});
});
