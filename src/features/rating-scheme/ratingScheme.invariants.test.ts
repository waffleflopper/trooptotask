import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PersonnelLookup } from '$features/personnel/contracts';
import {
	WORKFLOW_STEPS,
	type RatingDueStatus,
	type RatingSchemeEntry,
	type WorkflowStatus
} from '$features/rating-scheme/rating-scheme.types';
import { createRatingSchemeEntry } from '$features/rating-scheme/server/ratingSchemeEntryOperations.server';
import { createTestContext } from '$features/rating-scheme/server/ratingSchemePersistence.test-support.server';
import { workflowMoves, type WorkflowRoles } from '$features/rating-scheme/utils/evaluationWorkflow';
import {
	calculateThruDate,
	getExtendedAnnualWarning,
	getRatingDueStatus
} from '$features/rating-scheme/utils/ratingScheme';
import {
	createRatingSchemeEntryDraft,
	getRatingSchemeEntryDraftView
} from '$features/rating-scheme/utils/ratingSchemeEntryDraft';
import { groupRatingSchemeEntries } from '$features/rating-scheme/utils/ratingSchemeGroups';
import { parseDate } from '$lib/utils/dates';
import { addDays, daysBetween, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

const RATED = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const DUE_ORDER: Record<RatingDueStatus, number> = { current: 0, 'due-60': 1, 'due-30': 2, overdue: 3, completed: -1 };
const ALL_ROLES: WorkflowRoles[] = [
	{ intermediateRater: false, reviewer: false },
	{ intermediateRater: true, reviewer: false },
	{ intermediateRater: false, reviewer: true },
	{ intermediateRater: true, reviewer: true }
];
const indexOf = (status: WorkflowStatus) => WORKFLOW_STEPS.findIndex((step) => step.value === status);
const isPresent = (status: WorkflowStatus, roles: WorkflowRoles) => {
	const role = WORKFLOW_STEPS[indexOf(status)].role;
	return !role || roles[role];
};

function entry(overrides: Partial<RatingSchemeEntry> = {}): RatingSchemeEntry {
	return {
		id: 'e1',
		ratedPersonId: RATED,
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

function inDaylightSavingZone(run: () => void) {
	return () => {
		const original = process.env.TZ;
		process.env.TZ = 'America/New_York';
		try {
			run();
		} finally {
			if (original === undefined) delete process.env.TZ;
			else process.env.TZ = original;
		}
	};
}

describe('rating scheme workflow invariants', () => {
	it('PROVEN by exhaustion: every move lands on a step that exists for the roles, back goes earlier, next goes later', () => {
		// workflowMoves (evaluationWorkflow.ts:74). Domain: every workflow status plus "not tracked" x all four role sets.
		for (const roles of ALL_ROLES) {
			for (const status of [null, ...WORKFLOW_STEPS.map((step) => step.value)]) {
				for (const move of workflowMoves(status, roles)) {
					if (move.to !== null && !isPresent(move.to, roles)) {
						expect.fail(`${status} ${JSON.stringify(roles)}: ${move.kind} to absent step ${move.to}`);
					}
					if (status !== null && move.to !== null) {
						const delta = indexOf(move.to) - indexOf(status);
						if ((move.kind === 'back' && delta >= 0) || (move.kind === 'next' && delta <= 0)) {
							expect.fail(`${status}: ${move.kind} to ${move.to}`);
						}
					}
					if (move.kind === 'reopen' && status !== 'completed') expect.fail(`reopen from ${status}`);
				}
			}
		}
	});

	it('PROVEN by exhaustion: walking next from drafting visits every required step for the roles, in order, and ends at completed', () => {
		for (const roles of ALL_ROLES) {
			const visited: WorkflowStatus[] = ['drafting'];
			for (let guard = 0; guard < WORKFLOW_STEPS.length; guard++) {
				const next = workflowMoves(visited.at(-1)!, roles).find((move) => move.kind === 'next');
				if (!next) break;
				visited.push(next.to!);
			}
			const expected = WORKFLOW_STEPS.filter((step) => !step.optional && isPresent(step.value, roles)).map(
				(step) => step.value
			);
			expect(visited).toEqual(expected);
			expect(visited.at(-1)).toBe('completed');
		}
	});
});

describe('rating scheme due date invariants', () => {
	it(
		'PROVEN by exhaustion: due status steps current -> due-60 -> due-30 -> overdue with the thru day itself not overdue',
		inDaylightSavingZone(() => {
			// getRatingDueStatus (ratingScheme.ts:30). Domain: every thru date 2024-01-01..2027-12-31 and every viewing day
			// from 70 days before to 70 days after it, in the test runner's local zone, which crosses each DST change.
			const first = toDayNumber('2024-01-01');
			const last = toDayNumber('2027-12-31');
			for (let day = first; day <= last; day++) {
				const thru = fromDayNumber(day);
				let previous = -1;
				for (let daysLeft = 70; daysLeft >= -70; daysLeft--) {
					const status = getRatingDueStatus(thru, 'drafting', parseDate(addDays(thru, -daysLeft)));
					const expected: RatingDueStatus =
						daysLeft < 0 ? 'overdue' : daysLeft <= 30 ? 'due-30' : daysLeft <= 60 ? 'due-60' : 'current';
					if (status !== expected || DUE_ORDER[status] < previous) {
						expect.fail(`thru ${thru}, ${daysLeft} days left: ${status}, expected ${expected}`);
					}
					previous = DUE_ORDER[status];
				}
			}
		})
	);

	it('PROVEN by exhaustion: an Annual thru date is the day before the first anniversary, 364 or 365 days after the start', () => {
		// calculateThruDate (ratingScheme.ts:93). Domain: every start date 1950-01-01..2100-12-31.
		for (let day = toDayNumber('1950-01-01'); day <= toDayNumber('2100-12-31'); day++) {
			const start = fromDayNumber(day);
			const [year, month, date] = start.split('-').map(Number);
			const anniversary =
				month === 2 && date === 29
					? `${year + 1}-03-01`
					: `${year + 1}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
			const thru = calculateThruDate('AN', start);
			if (thru !== addDays(anniversary, -1) || ![364, 365].includes(daysBetween(start, thru))) {
				expect.fail(`start ${start} gave thru ${thru}`);
			}
		}
	});
});

describe('rating scheme grouping invariants', () => {
	const people: PersonnelLookup[] = ['p1', 'p2', 'p3'].map((id) => ({
		id,
		rank: 'SGT',
		lastName: id.toUpperCase(),
		firstName: 'Pat'
	})) as PersonnelLookup[];
	const evaluator = fc.oneof(
		fc.record({ personId: fc.constantFrom('p1', 'p2', 'p3'), name: fc.constant(null) }),
		fc.record({ personId: fc.constant(null), name: fc.constantFrom('Col Smith', 'Maj Doe') }),
		fc.constant({ personId: null, name: null })
	);
	const entries = fc.array(
		fc.record({
			senior: evaluator,
			rater: evaluator,
			end: fc.integer({ min: -100, max: 100 }).map((offset) => addDays('2026-10-19', offset)),
			workflowStatus: fc.constantFrom(null, 'drafting', 'completed') as fc.Arbitrary<WorkflowStatus | null>,
			archived: fc.boolean()
		}),
		{ maxLength: 15 }
	);

	it('every entry appears in exactly one rater group, and each senior group counts its entries and due items', () => {
		fc.assert(
			fc.property(entries, fc.constantFrom('urgency', 'seniorRaterAZ') as fc.Arbitrary<'urgency'>, (raw, sort) => {
				const list = raw.map((spec, index) =>
					entry({
						id: `e${index}`,
						seniorRaterPersonId: spec.senior.personId,
						seniorRaterName: spec.senior.name,
						raterPersonId: spec.rater.personId,
						raterName: spec.rater.name,
						ratingPeriodEnd: spec.end,
						workflowStatus: spec.workflowStatus,
						archivedAt: spec.archived ? '2026-01-01T00:00:00Z' : null
					})
				);
				const today = parseDate('2026-10-19');
				const groups = groupRatingSchemeEntries(list, people, sort, today);
				const seen = groups.flatMap((senior) => senior.raterGroups.flatMap((rater) => rater.entries.map((e) => e.id)));
				expect(seen.toSorted()).toEqual(list.map((e) => e.id).toSorted());
				for (const senior of groups) {
					const mine = senior.raterGroups.flatMap((rater) => rater.entries);
					expect(senior.entryCount).toBe(mine.length);
					for (const status of ['overdue', 'due-30', 'due-60'] as const) {
						const expected = mine.filter(
							(e) => e.archivedAt === null && getRatingDueStatus(e.ratingPeriodEnd, e.workflowStatus, today) === status
						).length;
						expect(senior.dueCounts[status]).toBe(expected);
					}
				}
				expect(groups.findIndex((g) => g.key === 'unassigned')).toBeOneOf([-1, groups.length - 1]);
			})
		);
	});
});

describe('rating scheme counterexamples', () => {
	function seededContext() {
		const ctx = createTestContext();
		ctx.store.seed(
			'personnel',
			[RATED, OTHER].map((id, index) => ({
				id,
				organization_id: ctx.auth.orgId,
				rank: 'SGT',
				last_name: `Person${index}`,
				first_name: 'Pat',
				group_id: null
			}))
		);
		return ctx;
	}

	describe('counterexamples', () => {
		it('the server saves an evaluation whose rater and senior rater are the rated Soldier', async () => {
			const saved = await createRatingSchemeEntry(seededContext(), {
				ratedPersonId: RATED,
				evalType: 'NCOER',
				raterPersonId: RATED,
				seniorRaterPersonId: RATED,
				ratingPeriodStart: '2026-01-01',
				ratingPeriodEnd: '2026-12-31'
			});
			expect(saved).toMatchObject({ ratedPersonId: RATED, raterPersonId: RATED, seniorRaterPersonId: RATED });
		});

		it('the server saves two evaluations that rate each other, a two-person rating cycle', async () => {
			const ctx = seededContext();
			const base = { evalType: 'NCOER', ratingPeriodStart: '2026-01-01', ratingPeriodEnd: '2026-12-31' };
			const first = await createRatingSchemeEntry(ctx, { ...base, ratedPersonId: RATED, raterPersonId: OTHER });
			const second = await createRatingSchemeEntry(ctx, { ...base, ratedPersonId: OTHER, raterPersonId: RATED });
			expect([first.raterPersonId, second.raterPersonId]).toEqual([OTHER, RATED]);
		});

		it('the server saves a rating period that ends before it starts', async () => {
			const saved = await createRatingSchemeEntry(seededContext(), {
				ratedPersonId: RATED,
				evalType: 'NCOER',
				raterPersonId: OTHER,
				seniorRaterPersonId: OTHER,
				ratingPeriodStart: '2026-12-31',
				ratingPeriodEnd: '2026-01-01'
			});
			expect(saved).toMatchObject({ ratingPeriodStart: '2026-12-31', ratingPeriodEnd: '2026-01-01' });
		});

		it('the entry form lets a Soldier be their own rater and senior rater', () => {
			const draft = createRatingSchemeEntryDraft(null);
			draft.ratedPersonId = RATED;
			draft.rater = { kind: 'person', personId: RATED };
			draft.seniorRater = { kind: 'person', personId: RATED };
			draft.ratingPeriodStart = '2026-01-01';
			draft.ratingPeriodEnd = '2026-12-31';
			expect(getRatingSchemeEntryDraftView(draft)).toMatchObject({ missingRequired: [], canSave: true });
		});

		it('the Extended Annual warning fires for exactly 15 months and stays silent for 15 months and a day', () => {
			// Thru dates are inclusive (calculateThruDate: an Annual ends the day before the anniversary).
			expect(getExtendedAnnualWarning('EA', 'NCOER', '2023-07-01', '2024-09-30')).toMatch(/exceeds 15 months/);
			expect(getExtendedAnnualWarning('EA', 'NCOER', '2025-01-01', '2026-04-01')).toBeNull();
		});

		it('an external senior rater named "unassigned" is filed with the entries that have no senior rater', () => {
			const groups = groupRatingSchemeEntries(
				[entry({ id: 'none' }), entry({ id: 'named', seniorRaterName: 'unassigned' })],
				[],
				'seniorRaterAZ',
				parseDate('2026-10-19')
			);
			expect(groups).toHaveLength(1);
			expect(groups[0]).toMatchObject({ key: 'unassigned', label: 'Not Set', entryCount: 2 });
		});
	});
});
