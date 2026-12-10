import { describe, expect, it, vi } from 'vitest';
import { createTestContext } from './ratingSchemePersistence.test-support.server';
import {
	changeRatingSchemeRater,
	createRatingSchemeEntry,
	updateRatingSchemeEntry
} from './ratingSchemeEntryOperations.server';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [SMITH, JONES, LEE, KING] = [id(1), id(2), id(3), id(4)];
const [E1, E2, E3] = [id(101), id(102), id(103)];

const period = { evalType: 'NCOER', ratingPeriodStart: '2026-01-01', ratingPeriodEnd: '2026-12-31' };

/** People by last name, each with the rank in the table. */
function contextWith(ranks: Record<string, string>) {
	const ctx = createTestContext();
	const people = { Smith: SMITH, Jones: JONES, Lee: LEE, King: KING };
	ctx.store.seed(
		'personnel',
		Object.entries(people).map(([lastName, personId]) => ({
			id: personId,
			organization_id: ctx.auth.orgId,
			rank: ranks[lastName] ?? 'SGT',
			last_name: lastName,
			first_name: 'Pat',
			group_id: null
		}))
	);
	return ctx;
}

/** A stored entry. The default rated person is Smith, with every chain role empty. */
function seedEntry(ctx: ReturnType<typeof contextWith>, entryId: string, values: Record<string, unknown> = {}) {
	ctx.store.seed('rating_scheme_entries', [
		{
			id: entryId,
			organization_id: ctx.auth.orgId,
			rated_person_id: SMITH,
			eval_type: 'NCOER',
			rater_person_id: null,
			senior_rater_person_id: null,
			intermediate_rater_person_id: null,
			reviewer_person_id: null,
			rating_period_start: '2026-01-01',
			rating_period_end: '2026-12-31',
			workflow_status: null,
			archived_at: null,
			...values
		}
	]);
}

const refused = (message: string) => ({ status: 400, message });

describe('Rating Scheme refuses a rating loop', () => {
	it('on a create that completes a two-person loop', async () => {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterPersonId: SMITH })
		).rejects.toMatchObject(
			refused('This makes a rating loop: SGT Smith rates SGT Jones and SGT Jones rates SGT Smith.')
		);
		expect(await ctx.store.findMany('rating_scheme_entries', ctx.auth.orgId)).toHaveLength(1);
	});

	it('through any chain role, around a ring of three people', async () => {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, senior_rater_person_id: JONES });
		seedEntry(ctx, E2, { rated_person_id: JONES, reviewer_person_id: LEE });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: LEE, intermediateRaterPersonId: SMITH })
		).rejects.toMatchObject(
			refused(
				'This makes a rating loop: SGT Smith rates SGT Lee, SGT Lee rates SGT Jones and SGT Jones rates SGT Smith.'
			)
		);
	});

	it('on an update that completes a loop, and saves nothing', async () => {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES });
		seedEntry(ctx, E2, { rated_person_id: JONES });

		await expect(updateRatingSchemeEntry(ctx, { id: E2, reviewerPersonId: SMITH })).rejects.toMatchObject({
			status: 400
		});
		expect(await ctx.store.findOne('rating_scheme_entries', ctx.auth.orgId, { id: E2 })).toMatchObject({
			reviewer_person_id: null
		});
	});

	it('on a change of rater that completes a loop', async () => {
		const ctx = contextWith({});
		const changeRater = vi.fn();
		ctx.ratingScheme.changeRater = changeRater;
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES });
		seedEntry(ctx, E2, { rated_person_id: JONES, rater_person_id: LEE });

		await expect(
			changeRatingSchemeRater(ctx, E2, { changeDate: '2026-06-30', raterPersonId: SMITH })
		).rejects.toMatchObject({ status: 400 });
		expect(changeRater).not.toHaveBeenCalled();
	});

	it('only for active entries: an archived entry cannot close a loop', async () => {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES, archived_at: '2026-02-01T00:00:00Z' });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterPersonId: SMITH })
		).resolves.toMatchObject({ ratedPersonId: JONES, raterPersonId: SMITH });
	});

	it('only for open entries: a completed evaluation cannot close a loop after a promotion', async () => {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES, workflow_status: 'completed' });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterPersonId: SMITH })
		).resolves.toMatchObject({ ratedPersonId: JONES, raterPersonId: SMITH });
	});

	it('only for people: a typed name is not a person, and rating oneself is the self-rating rule, not a loop', async () => {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterName: 'SGT Smith' })
		).resolves.toMatchObject({ raterPersonId: null });
		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: LEE, raterPersonId: LEE })
		).rejects.toMatchObject({ status: 400, message: 'The rated Soldier cannot be their own rater' });
	});
});

describe('Rating Scheme refuses a rater who is lower than the rated person', () => {
	it('with the names and ranks in the refusal', async () => {
		const ctx = contextWith({ Smith: 'SGT', Jones: 'SSG' });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterPersonId: SMITH })
		).rejects.toMatchObject(refused('SGT Smith cannot rate SSG Jones, who outranks them.'));
		expect(await ctx.store.findMany('rating_scheme_entries', ctx.auth.orgId)).toHaveLength(0);
	});

	it.each([
		['rater', 'raterPersonId'],
		['intermediate rater', 'intermediateRaterPersonId'],
		['senior rater', 'seniorRaterPersonId'],
		['reviewer', 'reviewerPersonId']
	])('in the %s role', async (_role, field) => {
		const ctx = contextWith({ Smith: 'SGT', Jones: 'SSG' });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, [field]: SMITH })
		).rejects.toMatchObject({ status: 400 });
	});

	it('allows an equal grade, even in a different rank or service', async () => {
		const ctx = contextWith({ Smith: 'SGT', Jones: 'SGT', Lee: 'PO2' });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterPersonId: SMITH })
		).resolves.toMatchObject({ raterPersonId: SMITH });
		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: LEE, raterPersonId: SMITH })
		).resolves.toMatchObject({ raterPersonId: SMITH });
	});

	it.each([
		['CW2', 'CSM', true],
		['CSM', 'CW2', false],
		['2LT', 'CW5', true],
		['CW5', '2LT', false],
		['CW2', 'CW3', false],
		['PO2', 'SGT', true]
	])(
		'puts a warrant above enlisted and below officer: %s rating %s is allowed: %s',
		async (raterRank, ratedRank, allowed) => {
			const ctx = contextWith({ Smith: raterRank, Jones: ratedRank });
			const save = createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterPersonId: SMITH });

			if (allowed) await expect(save).resolves.toMatchObject({ raterPersonId: SMITH });
			else {
				await expect(save).rejects.toMatchObject(
					refused(`${raterRank} Smith cannot rate ${ratedRank} Jones, who outranks them.`)
				);
			}
		}
	);

	it.each(['CIV', 'CUSTOM', 'Not a rank'])('skips the check when either person is %s', async (rank) => {
		const ctx = contextWith({ Smith: rank, Jones: 'CSM', Lee: 'PV1' });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterPersonId: SMITH })
		).resolves.toMatchObject({ raterPersonId: SMITH });
		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: SMITH, raterPersonId: LEE })
		).resolves.toMatchObject({ raterPersonId: LEE });
	});

	it('skips a rater typed as a name', async () => {
		const ctx = contextWith({ Jones: 'COL' });

		await expect(
			createRatingSchemeEntry(ctx, { ...period, ratedPersonId: JONES, raterName: 'SPC Anyone' })
		).resolves.toMatchObject({ raterPersonId: null, raterName: 'SPC Anyone' });
	});
});

describe('Rating Scheme warns about an existing violation and does not block a change that leaves it alone', () => {
	function withLowerRankedRater() {
		const ctx = contextWith({ Smith: 'SSG', Jones: 'SGT', King: 'SFC' });
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES, senior_rater_person_id: LEE });
		return ctx;
	}

	function withLoop() {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES });
		seedEntry(ctx, E2, { rated_person_id: JONES, rater_person_id: SMITH });
		return ctx;
	}

	it('saves a note, a period or another role on an entry whose rater is too low', async () => {
		const ctx = withLowerRankedRater();

		await expect(
			updateRatingSchemeEntry(ctx, { id: E1, notes: 'Updated', raterPersonId: JONES })
		).resolves.toMatchObject({
			notes: 'Updated'
		});
		await expect(updateRatingSchemeEntry(ctx, { id: E1, seniorRaterPersonId: KING })).resolves.toMatchObject({
			seniorRaterPersonId: KING
		});
	});

	it('saves a note, a period or another role on an entry in a loop', async () => {
		const ctx = withLoop();

		await expect(
			updateRatingSchemeEntry(ctx, { id: E1, notes: 'Updated', raterPersonId: JONES })
		).resolves.toMatchObject({
			notes: 'Updated'
		});
		await expect(updateRatingSchemeEntry(ctx, { id: E2, reviewerPersonId: LEE })).resolves.toMatchObject({
			reviewerPersonId: LEE
		});
	});

	it('refuses a change that sets a role to a rater who breaks a rule, and allows the fix', async () => {
		const lower = withLowerRankedRater();
		await expect(
			updateRatingSchemeEntry(lower, { id: E1, raterPersonId: JONES, reviewerPersonId: JONES })
		).rejects.toMatchObject({
			status: 400
		});
		await expect(updateRatingSchemeEntry(lower, { id: E1, raterPersonId: KING })).resolves.toMatchObject({
			raterPersonId: KING
		});

		const loop = withLoop();
		await expect(updateRatingSchemeEntry(loop, { id: E1, raterPersonId: LEE })).resolves.toMatchObject({
			raterPersonId: LEE
		});
		await expect(updateRatingSchemeEntry(loop, { id: E1, seniorRaterPersonId: JONES })).rejects.toMatchObject({
			status: 400
		});
	});

	it('refuses a change of rated person that keeps the violation, since every role is then set again', async () => {
		const ctx = contextWith({ Smith: 'SSG', Jones: 'SGT', Lee: 'SFC' });
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES });

		await expect(updateRatingSchemeEntry(ctx, { id: E1, ratedPersonId: LEE })).rejects.toMatchObject(
			refused('SGT Jones cannot rate SFC Lee, who outranks them.')
		);
	});

	it('does not count an archived entry as a loop, so its archive can be edited', async () => {
		const ctx = contextWith({});
		seedEntry(ctx, E1, { rated_person_id: SMITH, rater_person_id: JONES });
		seedEntry(ctx, E3, { rated_person_id: JONES, rater_person_id: SMITH, archived_at: '2026-02-01T00:00:00Z' });

		await expect(updateRatingSchemeEntry(ctx, { id: E3, raterPersonId: KING })).resolves.toMatchObject({
			raterPersonId: KING
		});
	});
});
