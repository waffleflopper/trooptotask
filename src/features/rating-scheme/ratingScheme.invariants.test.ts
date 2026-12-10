import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PersonnelLookup } from '$features/personnel/contracts';
import {
	WORKFLOW_STEPS,
	type RatingDueStatus,
	type RatingSchemeEntry,
	type WorkflowStatus
} from '$features/rating-scheme/rating-scheme.types';
import {
	changeRatingSchemeRater,
	createRatingSchemeEntry,
	updateRatingSchemeEntry
} from '$features/rating-scheme/server/ratingSchemeEntryOperations.server';
import { createTestContext } from '$features/rating-scheme/server/ratingSchemePersistence.test-support.server';
import { workflowMoves, type WorkflowRoles } from '$features/rating-scheme/utils/evaluationWorkflow';
import {
	calculateThruDate,
	getExtendedAnnualWarning,
	getRatingDueStatus
} from '$features/rating-scheme/utils/ratingScheme';
import {
	createRatingSchemeEntryDraft,
	getRatingSchemeEntryDraftView,
	setEvaluatorFromPicker
} from '$features/rating-scheme/utils/ratingSchemeEntryDraft';
import { groupRatingSchemeEntries } from '$features/rating-scheme/utils/ratingSchemeGroups';
import { parseDate } from '$lib/utils/dates';
import { addDays, daysBetween, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import { RequestFailure } from '$lib/errors';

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
		for (let day = toDayNumber('2023-01-01'); day <= toDayNumber('2070-12-31'); day++) {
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

describe('rating scheme extended annual invariants', () => {
	const daysInMonth = (year: number, monthIndex: number) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
	const sameDateMonthsOn = (start: string, months: number) => {
		const [year, month, date] = start.split('-').map(Number);
		const index = year * 12 + (month - 1) + months;
		const targetYear = Math.floor(index / 12);
		const targetMonth = index % 12;
		return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(date, daysInMonth(targetYear, targetMonth))).padStart(2, '0')}`;
	};

	it(
		'PROVEN by exhaustion: the warning fires exactly when the inclusive period is longer than 15 (NCOER) or 16 calendar months, for every start 2020-2030',
		inDaylightSavingZone(() => {
			for (let day = toDayNumber('2020-01-01'); day <= toDayNumber('2030-12-31'); day++) {
				const start = fromDayNumber(day);
				for (const [evalType, months] of [
					['NCOER', 15],
					['OER', 16],
					['WOER', 16]
				] as const) {
					const limit = daysBetween(start, sameDateMonthsOn(start, months));
					for (let offset = -3; offset <= 3; offset++) {
						const end = addDays(start, limit + offset - 1);
						const longerThanAllowed = daysBetween(start, end) + 1 > limit;
						const warning = getExtendedAnnualWarning('EA', evalType, start, end);
						if ((warning !== null) !== longerThanAllowed) {
							expect.fail(`${evalType} ${start}..${end}: ${warning}`);
						}
					}
				}
			}
		})
	);

	it('exactly 15 months is silent for an NCOER and 15 months and a day warns', () => {
		expect(getExtendedAnnualWarning('EA', 'NCOER', '2023-07-01', '2024-09-30')).toBeNull();
		expect(getExtendedAnnualWarning('EA', 'NCOER', '2025-01-01', '2026-04-01')).toMatch(/exceeds 15 months/);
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
		fc.record({ personId: fc.constant(null), name: fc.constantFrom('Col Smith', 'Maj Doe', 'unassigned') }),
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
				const notSet = groups.find((g) => g.key === 'unassigned');
				const withoutSenior = list.filter((e) => !e.seniorRaterPersonId && !e.seniorRaterName);
				expect(notSet?.entryCount ?? 0).toBe(withoutSenior.length);
				for (const group of groups) {
					if (group.key !== 'unassigned') expect(group.label).not.toBe('Not Set');
				}
			})
		);
	});

	it('an outside senior rater typed "unassigned" is a group of their own, apart from entries with no senior rater', () => {
		const groups = groupRatingSchemeEntries(
			[entry({ id: 'none' }), entry({ id: 'named', seniorRaterName: 'unassigned' })],
			[],
			'seniorRaterAZ',
			parseDate('2026-10-19')
		);
		expect(groups.map((g) => [g.label, g.external, g.entryCount])).toEqual([
			['unassigned', true, 1],
			['Not Set', false, 1]
		]);
		const raters = groupRatingSchemeEntries(
			[entry({ id: 'none' }), entry({ id: 'named', raterName: 'unassigned' })],
			[],
			'seniorRaterAZ',
			parseDate('2026-10-19')
		);
		expect(raters[0].raterGroups.map((g) => [g.label, g.external, g.entries.length])).toEqual([
			['unassigned', true, 1],
			['Not Set', false, 1]
		]);
	});
});

describe('rating scheme entry rule invariants', () => {
	const PERIOD_START = '2026-01-01';
	const base = { evalType: 'NCOER', ratingPeriodStart: PERIOD_START, ratingPeriodEnd: '2026-12-31' };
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
	const evaluator = fc.constantFrom<string | null | undefined>(RATED, RATED.toUpperCase(), OTHER, null, undefined);
	const day = fc.constantFrom('2025-12-31', '2026-01-01', '2026-06-15', '2026-12-31', '2027-01-01');
	const breaksARule = (spec: {
		rater?: string | null;
		intermediate?: string | null;
		senior?: string | null;
		start: string;
		end: string;
	}) => [spec.rater, spec.intermediate, spec.senior].some((id) => id?.toLowerCase() === RATED) || spec.end < spec.start;
	const failureOf = async (run: Promise<unknown>) => {
		try {
			await run;
			return null;
		} catch (error) {
			return error;
		}
	};

	it('HOLDS (tested): the server saves an entry exactly when no rater, intermediate rater or senior rater is the rated Soldier and the period does not end before it starts', async () => {
		await fc.assert(
			fc.asyncProperty(evaluator, evaluator, evaluator, day, day, async (rater, intermediate, senior, start, end) => {
				const ctx = seededContext();
				const failure = await failureOf(
					createRatingSchemeEntry(ctx, {
						...base,
						ratedPersonId: RATED,
						raterPersonId: rater,
						intermediateRaterPersonId: intermediate,
						seniorRaterPersonId: senior,
						ratingPeriodStart: start,
						ratingPeriodEnd: end
					})
				);
				const stored = await ctx.ratingScheme.countEntries();
				if (breaksARule({ rater, intermediate, senior, start, end })) {
					expect(failure).toBeInstanceOf(RequestFailure);
					expect(failure).toMatchObject({ status: 400 });
					expect(stored).toBe(0);
				} else {
					expect(failure).toBeNull();
					expect(stored).toBe(1);
				}
			}),
			{ numRuns: 300 }
		);
	});

	it('HOLDS (tested): an edit leaves a saved entry that follows the rules, or is refused and changes nothing', async () => {
		await fc.assert(
			fc.asyncProperty(evaluator, evaluator, evaluator, day, day, async (rater, intermediate, senior, start, end) => {
				const ctx = seededContext();
				const saved = await createRatingSchemeEntry(ctx, {
					...base,
					ratedPersonId: RATED,
					raterPersonId: OTHER,
					seniorRaterPersonId: OTHER
				});
				const failure = await failureOf(
					updateRatingSchemeEntry(ctx, {
						id: saved.id,
						raterPersonId: rater,
						intermediateRaterPersonId: intermediate,
						seniorRaterPersonId: senior,
						ratingPeriodStart: start,
						ratingPeriodEnd: end
					})
				);
				const after = (await ctx.ratingScheme.findWriteReference(saved.id))!;
				if (breaksARule({ rater, intermediate, senior, start, end })) {
					expect(failure).toMatchObject({ status: 400 });
					expect(after).toMatchObject({ raterPersonId: OTHER, ratingPeriodStart: PERIOD_START });
				} else {
					expect(failure).toBeNull();
					expect(after).toMatchObject({ ratingPeriodStart: start, ratingPeriodEnd: end });
				}
			}),
			{ numRuns: 300 }
		);
	});

	it('HOLDS (tested): an edit that sends only one date is checked against the other saved date', async () => {
		const ctx = seededContext();
		const saved = await createRatingSchemeEntry(ctx, { ...base, ratedPersonId: RATED, raterPersonId: OTHER });
		await expect(updateRatingSchemeEntry(ctx, { id: saved.id, ratingPeriodEnd: '2025-12-31' })).rejects.toMatchObject({
			status: 400,
			message: 'The rating period cannot end before it starts'
		});
		await expect(updateRatingSchemeEntry(ctx, { id: saved.id, ratingPeriodStart: '2027-01-01' })).rejects.toMatchObject(
			{
				status: 400
			}
		);
		await expect(updateRatingSchemeEntry(ctx, { id: saved.id, ratingPeriodEnd: PERIOD_START })).resolves.toMatchObject({
			ratingPeriodEnd: PERIOD_START
		});
	});

	it('HOLDS (tested): an edit that moves the entry to another rated Soldier is checked against the saved raters', async () => {
		const ctx = seededContext();
		const saved = await createRatingSchemeEntry(ctx, { ...base, ratedPersonId: RATED, raterPersonId: OTHER });
		await expect(updateRatingSchemeEntry(ctx, { id: saved.id, ratedPersonId: OTHER })).rejects.toMatchObject({
			status: 400,
			message: 'The rated Soldier cannot be their own rater'
		});
	});

	it('HOLDS (tested): changing the rater to the rated Soldier is refused before anything is saved', async () => {
		const ctx = seededContext();
		const saved = await createRatingSchemeEntry(ctx, { ...base, ratedPersonId: RATED, raterPersonId: OTHER });
		await expect(
			changeRatingSchemeRater(ctx, saved.id, { changeDate: '2026-06-30', raterPersonId: RATED })
		).rejects.toMatchObject({ status: 400, message: 'The rated Soldier cannot be their own rater' });
		expect(await ctx.ratingScheme.countEntries()).toBe(1);
	});

	const STORED = '00000000-0000-4000-8000-0000000000e1';
	type Roles = {
		rater: string | null;
		intermediate: string | null;
		senior: string | null;
		start: string;
		end: string;
	};
	const legacy: Roles = { rater: RATED, intermediate: null, senior: RATED, start: '2026-12-31', end: '2026-01-01' };
	function contextStoring(saved: Roles) {
		const ctx = seededContext();
		ctx.store.seed('rating_scheme_entries', [
			{
				id: STORED,
				organization_id: ctx.auth.orgId,
				rated_person_id: RATED,
				eval_type: 'NCOER',
				rater_person_id: saved.rater,
				intermediate_rater_person_id: saved.intermediate,
				senior_rater_person_id: saved.senior,
				reviewer_person_id: null,
				rating_period_start: saved.start,
				rating_period_end: saved.end,
				notes: null
			}
		]);
		return ctx;
	}

	it('HOLDS (tested): a stored entry that already breaks the rules takes an edit of another field, alone or with every field resent', async () => {
		const ctx = contextStoring(legacy);
		await expect(updateRatingSchemeEntry(ctx, { id: STORED, notes: 'Alone' })).resolves.toMatchObject({
			notes: 'Alone'
		});
		await expect(
			updateRatingSchemeEntry(ctx, {
				id: STORED,
				ratedPersonId: RATED,
				evalType: 'NCOER',
				raterPersonId: RATED.toUpperCase(),
				intermediateRaterPersonId: null,
				seniorRaterPersonId: RATED,
				ratingPeriodStart: legacy.start,
				ratingPeriodEnd: legacy.end,
				notes: 'Resent'
			})
		).resolves.toMatchObject({ notes: 'Resent' });
	});

	it('HOLDS (tested): a stored entry that breaks several rules is repaired one field at a time', async () => {
		const ctx = contextStoring(legacy);
		await updateRatingSchemeEntry(ctx, { id: STORED, seniorRaterPersonId: OTHER });
		await updateRatingSchemeEntry(ctx, { id: STORED, ratingPeriodEnd: '2027-01-01' });
		await updateRatingSchemeEntry(ctx, { id: STORED, raterPersonId: OTHER });
		expect(await ctx.ratingScheme.findWriteReference(STORED)).toMatchObject({
			raterPersonId: OTHER,
			seniorRaterPersonId: OTHER,
			ratingPeriodStart: '2026-12-31',
			ratingPeriodEnd: '2027-01-01'
		});
	});

	it('HOLDS (tested): an edit of any stored entry is refused exactly when it changes a rule field into a violation', async () => {
		const savedEvaluator = fc.constantFrom<string | null>(RATED, OTHER, null);
		const sentDay = fc.option(day, { nil: undefined });
		await fc.assert(
			fc.asyncProperty(
				fc.record({
					rater: savedEvaluator,
					intermediate: savedEvaluator,
					senior: savedEvaluator,
					start: day,
					end: day
				}),
				fc.record({ rater: evaluator, intermediate: evaluator, senior: evaluator, start: sentDay, end: sentDay }),
				async (saved, sent) => {
					const edited: Roles = {
						rater: sent.rater === undefined ? saved.rater : sent.rater,
						intermediate: sent.intermediate === undefined ? saved.intermediate : sent.intermediate,
						senior: sent.senior === undefined ? saved.senior : sent.senior,
						start: sent.start ?? saved.start,
						end: sent.end ?? saved.end
					};
					const refused =
						(['rater', 'intermediate', 'senior'] as const).some(
							(role) => edited[role]?.toLowerCase() === RATED && saved[role] !== RATED
						) ||
						(edited.end < edited.start && (edited.start !== saved.start || edited.end !== saved.end));
					const stored = entry({
						raterPersonId: saved.rater,
						intermediateRaterPersonId: saved.intermediate,
						seniorRaterPersonId: saved.senior,
						ratingPeriodStart: saved.start,
						ratingPeriodEnd: saved.end
					});
					const picked = (personId: string | null) => setEvaluatorFromPicker(personId ? { personId } : null);
					const form = createRatingSchemeEntryDraft(stored);
					form.rater = picked(edited.rater);
					form.showIntermediate = !!edited.intermediate;
					form.intermediateRater = picked(edited.intermediate);
					form.seniorRater = picked(edited.senior);
					form.ratingPeriodStart = edited.start;
					form.ratingPeriodEnd = edited.end;
					expect(getRatingSchemeEntryDraftView(form, stored).problems.length > 0).toBe(refused);
					const ctx = contextStoring(saved);
					const failure = await failureOf(
						updateRatingSchemeEntry(ctx, {
							id: STORED,
							raterPersonId: sent.rater,
							intermediateRaterPersonId: sent.intermediate,
							seniorRaterPersonId: sent.senior,
							ratingPeriodStart: sent.start,
							ratingPeriodEnd: sent.end,
							notes: 'Edited'
						})
					);
					const after = await ctx.store.findOne<Record<string, unknown>>('rating_scheme_entries', ctx.auth.orgId, {
						id: STORED
					});
					if (refused) {
						expect(failure).toMatchObject({ status: 400 });
						expect(after).toMatchObject({ notes: null, rating_period_end: saved.end });
					} else {
						expect(failure).toBeNull();
						expect(after).toMatchObject({ notes: 'Edited', rating_period_end: edited.end });
					}
				}
			),
			{ numRuns: 400 }
		);
	});

	it('HOLDS (tested): the entry form cannot be saved when the rated Soldier is their own rater, intermediate rater or senior rater, or the period ends before it starts', () => {
		const draft = createRatingSchemeEntryDraft(null);
		draft.ratedPersonId = RATED;
		draft.rater = { kind: 'person', personId: RATED };
		draft.seniorRater = { kind: 'person', personId: RATED };
		draft.showIntermediate = true;
		draft.intermediateRater = { kind: 'person', personId: RATED.toUpperCase() };
		draft.ratingPeriodStart = '2026-12-31';
		draft.ratingPeriodEnd = '2026-01-01';
		const view = getRatingSchemeEntryDraftView(draft, null);
		expect(view).toMatchObject({ missingRequired: [], canSave: false });
		expect(view.problems.map((problem) => problem.field).toSorted()).toEqual(
			['intermediateRater', 'rater', 'ratingPeriodEnd', 'seniorRater'].toSorted()
		);

		draft.rater = { kind: 'person', personId: OTHER };
		draft.seniorRater = { kind: 'external', name: 'Col Smith' };
		draft.showIntermediate = false;
		draft.ratingPeriodStart = '2026-01-01';
		draft.ratingPeriodEnd = '2026-01-01';
		expect(getRatingSchemeEntryDraftView(draft, null)).toMatchObject({ problems: [], canSave: true });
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

	describe('rating chain rules', () => {
		const base = { evalType: 'NCOER', ratingPeriodStart: '2026-01-01', ratingPeriodEnd: '2026-12-31' };

		it('the server refuses two evaluations that rate each other, a two-person rating cycle', async () => {
			const ctx = seededContext();
			await createRatingSchemeEntry(ctx, { ...base, ratedPersonId: RATED, raterPersonId: OTHER });
			await expect(
				createRatingSchemeEntry(ctx, { ...base, ratedPersonId: OTHER, raterPersonId: RATED })
			).rejects.toMatchObject({ status: 400, message: /^This makes a rating loop: /u });
			expect(await ctx.store.findMany('rating_scheme_entries', ctx.auth.orgId)).toHaveLength(1);
		});

		it('the server refuses a rater who is lower than the rated Soldier and allows an equal grade', async () => {
			const ctx = seededContext();
			await createRatingSchemeEntry(ctx, { ...base, ratedPersonId: RATED, raterPersonId: OTHER });
			await ctx.store.update('personnel', ctx.auth.orgId, RATED, { rank: 'SSG' });
			await expect(
				createRatingSchemeEntry(ctx, { ...base, ratedPersonId: RATED, seniorRaterPersonId: OTHER })
			).rejects.toMatchObject({ status: 400, message: 'SGT Person1 cannot rate SSG Person0, who outranks them.' });
		});
	});
});
