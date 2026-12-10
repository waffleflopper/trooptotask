import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TablesInsert } from '$lib/server/database.types';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { RatingSchemeCreateValues } from '../contracts';
import type { WorkflowStatus } from '../rating-scheme.types';
import { EVALUATION_MOVED } from './ratingSchemeLifecycleFailure.server';
import { createSupabaseRatingSchemePersistence } from './ratingSchemePersistence.server';

type EntryRow = Omit<TablesInsert<'rating_scheme_entries'>, 'organization_id' | 'rated_person_id'>;

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function addPerson(orgId: string, lastName: string) {
	const { id } = await must(
		db.service
			.from('personnel')
			.insert({
				organization_id: orgId,
				rank: 'SGT',
				first_name: 'Contract',
				last_name: lastName,
				slug: `contract-${randomUUID()}`
			})
			.select('id')
			.single()
	);
	return id;
}

async function ratingSchemeOrganization() {
	const orgId = await db.createOrganization();
	const ratedPersonId = await addPerson(orgId, 'Rated');
	const operator = await db.signInMember(orgId, { lane: 'ratingScheme', level: 'operate' });
	const viewer = await db.signInMember(orgId, { lane: 'ratingScheme', level: 'view' });

	async function seed(rows: EntryRow[], personId = ratedPersonId) {
		const saved = await must(
			db.service
				.from('rating_scheme_entries')
				.insert(rows.map((row) => ({ ...row, organization_id: orgId, rated_person_id: personId })))
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	return {
		orgId,
		ratedPersonId,
		operatorRatingScheme: createSupabaseRatingSchemePersistence(operator, orgId),
		viewerRatingScheme: createSupabaseRatingSchemePersistence(viewer, orgId),
		seed,
		async seedOne(row: Partial<EntryRow> = {}) {
			const [id] = await seed([{ ...openEntry, ...row }]);
			return id;
		},
		async stored(id: string) {
			return must(db.service.from('rating_scheme_entries').select('*').eq('id', id).maybeSingle());
		},
		async count() {
			const rows = await must(db.service.from('rating_scheme_entries').select('id').eq('organization_id', orgId));
			return rows.length;
		}
	};
}

const openEntry: EntryRow = {
	eval_type: 'NCOER',
	rater_name: 'SSG Current',
	senior_rater_name: 'MSG Senior',
	rating_period_start: '2026-01-01',
	rating_period_end: '2026-12-31',
	notes: 'Keep with the closed report',
	report_type: 'AN'
};

const savedFields = [
	'id',
	'organization_id',
	'ratedPersonId',
	'evalType',
	'raterPersonId',
	'raterName',
	'seniorRaterPersonId',
	'seniorRaterName',
	'intermediateRaterPersonId',
	'intermediateRaterName',
	'reviewerPersonId',
	'reviewerName',
	'ratingPeriodStart',
	'ratingPeriodEnd',
	'notes',
	'reportType',
	'workflowStatus',
	'archivedAt',
	'created_at',
	'updated_at'
].sort();

describe('Rating Scheme entries in Postgres', () => {
	it('creates an entry in its own Organization, not tracked, with blanks stored as null', async () => {
		const org = await ratingSchemeOrganization();
		const raterId = await addPerson(org.orgId, 'Rater');
		const supplied = {
			ratedPersonId: org.ratedPersonId,
			evalType: 'NCOER',
			raterPersonId: raterId,
			raterName: '',
			seniorRaterName: 'COL Senior',
			ratingPeriodStart: '2026-10-05',
			ratingPeriodEnd: '2027-10-04',
			reportType: 'historical-report',
			organization_id: randomUUID(),
			workflowStatus: 'completed',
			archivedAt: '2026-01-01T00:00:00Z'
		} as RatingSchemeCreateValues;

		const created = await org.operatorRatingScheme.create(supplied);

		expect(Object.keys(created).sort()).toEqual(savedFields);
		expect(created).toMatchObject({
			organization_id: org.orgId,
			ratedPersonId: org.ratedPersonId,
			evalType: 'NCOER',
			raterPersonId: raterId,
			raterName: null,
			seniorRaterPersonId: null,
			seniorRaterName: 'COL Senior',
			intermediateRaterName: null,
			reviewerPersonId: null,
			ratingPeriodStart: '2026-10-05',
			ratingPeriodEnd: '2027-10-04',
			notes: null,
			reportType: 'historical-report',
			workflowStatus: null,
			archivedAt: null
		});
		expect(await org.operatorRatingScheme.listWorkspace()).toEqual([created]);
	});

	it('lists every entry past one page, by period end then id, and none from another Organization', async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		const ids = await org.seed(Array.from({ length: 1001 }, () => openEntry));
		const [later] = await org.seed([{ ...openEntry, rating_period_end: '2027-06-30' }]);
		await other.seedOne();

		const listed = await org.operatorRatingScheme.listWorkspace();

		expect(listed.map((entry) => entry.id)).toEqual([...ids.sort(), later]);
	});

	it("lists one Person's entries, newest period end first, past one page", async () => {
		const org = await ratingSchemeOrganization();
		const otherPerson = await addPerson(org.orgId, 'Other');
		const tied = await org.seed(Array.from({ length: 1001 }, () => openEntry));
		const [earlier] = await org.seed([
			{ ...openEntry, rating_period_start: '2025-01-01', rating_period_end: '2025-12-31' }
		]);
		await org.seed([openEntry], otherPerson);

		const listed = await org.operatorRatingScheme.listPersonReadiness(org.ratedPersonId);

		expect(listed.map((entry) => entry.id)).toEqual([...tied.sort().reverse(), earlier]);
		expect(await org.operatorRatingScheme.listPersonReadiness(randomUUID())).toEqual([]);
	});

	it("reads an entry's evaluators for a write, and nothing for a missing or foreign entry", async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		const raterId = await addPerson(org.orgId, 'Rater');
		const reviewerId = await addPerson(org.orgId, 'Reviewer');
		const id = await org.seedOne({ rater_person_id: raterId, reviewer_person_id: reviewerId });

		expect(await org.operatorRatingScheme.findWriteReference(id)).toEqual({
			ratedPersonId: org.ratedPersonId,
			raterPersonId: raterId,
			seniorRaterPersonId: null,
			intermediateRaterPersonId: null,
			reviewerPersonId: reviewerId,
			ratingPeriodStart: '2026-01-01',
			ratingPeriodEnd: '2026-12-31'
		});
		expect(await org.operatorRatingScheme.findWriteReference(randomUUID())).toBeNull();
		expect(await org.operatorRatingScheme.findWriteReference(await other.seedOne())).toBeNull();
	});

	it('refuses a rater, intermediate rater or senior rater equal to the rated Person, on create and on update', async () => {
		const org = await ratingSchemeOrganization();
		const raterId = await addPerson(org.orgId, 'Rater');
		const entry = {
			ratedPersonId: org.ratedPersonId,
			evalType: 'NCOER' as const,
			ratingPeriodStart: '2026-01-01',
			ratingPeriodEnd: '2026-12-31'
		};
		for (const field of ['raterPersonId', 'intermediateRaterPersonId', 'seniorRaterPersonId'] as const) {
			await expect(
				org.operatorRatingScheme.create({ ...entry, [field]: org.ratedPersonId }),
				field
			).rejects.toMatchObject({ status: 400, message: expect.stringContaining('rated Soldier cannot be their own') });
		}
		expect(await org.count()).toBe(0);

		const id = await org.seedOne({ rater_person_id: raterId });
		const saved = await org.stored(id);
		for (const field of ['raterPersonId', 'intermediateRaterPersonId', 'seniorRaterPersonId'] as const) {
			await expect(org.operatorRatingScheme.update(id, { [field]: org.ratedPersonId }), field).rejects.toMatchObject({
				status: 400,
				message: expect.stringContaining('rated Soldier cannot be their own')
			});
		}
		expect(await org.stored(id)).toEqual(saved);
		await expect(org.operatorRatingScheme.update(id, { seniorRaterPersonId: raterId })).resolves.toMatchObject({
			seniorRaterPersonId: raterId
		});

		const open = await org.seedOne();
		await expect(
			org.operatorRatingScheme.changeRater(open, {
				changeDate: '2026-06-30',
				raterPersonId: org.ratedPersonId,
				raterName: null
			})
		).rejects.toMatchObject({ status: 400 });
		expect(await org.stored(open)).toMatchObject({ archived_at: null, rating_period_end: '2026-12-31' });
		expect(await org.count()).toBe(2);
	});

	it('refuses a rating period that ends before it starts, on create and on update', async () => {
		const org = await ratingSchemeOrganization();
		await expect(
			org.operatorRatingScheme.create({
				ratedPersonId: org.ratedPersonId,
				evalType: 'NCOER',
				ratingPeriodStart: '2026-12-31',
				ratingPeriodEnd: '2026-01-01'
			})
		).rejects.toMatchObject({ status: 400, message: 'The rating period cannot end before it starts' });
		expect(await org.count()).toBe(0);

		const id = await org.seedOne();
		await expect(org.operatorRatingScheme.update(id, { ratingPeriodEnd: '2025-12-31' })).rejects.toMatchObject({
			status: 400
		});
		expect((await org.stored(id))?.rating_period_end).toBe('2026-12-31');
		await expect(org.operatorRatingScheme.update(id, { ratingPeriodEnd: '2026-01-01' })).resolves.toMatchObject({
			ratingPeriodEnd: '2026-01-01'
		});
	});

	it('counts only its own Organization', async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		expect(await org.operatorRatingScheme.countEntries()).toBe(0);
		await org.seed([openEntry, openEntry]);
		await other.seedOne();

		expect(await org.operatorRatingScheme.countEntries()).toBe(2);
	});

	it('updates only the fields it is given and answers null for a missing or foreign entry', async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		const id = await org.seedOne({ intermediate_rater_name: 'MAJ Middle' });
		const foreign = await other.seedOne();
		const before = await org.stored(id);

		const updated = await org.operatorRatingScheme.update(id, { notes: 'Edited', intermediateRaterName: '' });

		expect(updated).toMatchObject({
			id,
			notes: 'Edited',
			intermediateRaterName: null,
			raterName: 'SSG Current',
			seniorRaterName: 'MSG Senior',
			created_at: before?.created_at
		});
		expect(await org.operatorRatingScheme.update(randomUUID(), { notes: 'Lost' })).toBeNull();
		expect(await org.operatorRatingScheme.update(foreign, { notes: 'Lost' })).toBeNull();
		expect((await other.stored(foreign))?.notes).toBe(openEntry.notes);
	});

	it('lets only an admin delete an entry, once, and never in another Organization', async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		const admin = createSupabaseRatingSchemePersistence(
			await db.signInMember(org.orgId, { lane: 'ratingScheme', level: 'operate', role: 'admin' }),
			org.orgId
		);
		const id = await org.seedOne();
		const foreign = await other.seedOne();

		await org.viewerRatingScheme.delete(id);
		await org.operatorRatingScheme.delete(id);
		await admin.delete(foreign);
		expect(await org.stored(id)).not.toBeNull();
		expect(await other.stored(foreign)).not.toBeNull();

		await admin.delete(id);
		await admin.delete(id);
		expect(await org.stored(id)).toBeNull();
	});

	it('keeps an admin of two Organizations to the one the adapter was opened for', async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		const ratingScheme = createSupabaseRatingSchemePersistence(
			await db.signInMember([org.orgId, other.orgId], { lane: 'ratingScheme', level: 'operate', role: 'admin' }),
			org.orgId
		);
		const id = await org.seedOne();
		const foreign = await other.seedOne();

		expect((await ratingScheme.listWorkspace()).map((entry) => entry.id)).toEqual([id]);
		expect(await ratingScheme.listPersonReadiness(other.ratedPersonId)).toEqual([]);
		expect(await ratingScheme.countEntries()).toBe(1);
		expect(await ratingScheme.findWriteReference(foreign)).toBeNull();
		expect(await ratingScheme.update(foreign, { notes: 'Lost' })).toBeNull();
		await ratingScheme.delete(foreign);
		await expect(ratingScheme.transition(foreign, { from: null, to: 'drafting' })).rejects.toMatchObject({
			status: 404
		});
		await expect(ratingScheme.setArchived(foreign, true)).rejects.toMatchObject({ status: 404 });
		await expect(
			ratingScheme.changeRater(foreign, { changeDate: '2026-06-30', raterPersonId: null, raterName: 'SSG New' })
		).rejects.toMatchObject({ status: 404 });
		expect(await other.stored(foreign)).toMatchObject({
			notes: openEntry.notes,
			workflow_status: null,
			archived_at: null,
			report_type: 'AN'
		});
		expect(await other.count()).toBe(1);
	});
});

describe('Rating Scheme workflow moves in Postgres', () => {
	async function at(step: WorkflowStatus | null, row: Partial<EntryRow> = {}) {
		const org = await ratingSchemeOrganization();
		const id = await org.seedOne({ workflow_status: step, ...row });
		return { ...org, id };
	}

	it('moves past an absent intermediate rater and back again', async () => {
		const { operatorRatingScheme: ratingScheme, id } = await at('rater-signed');

		await expect(ratingScheme.transition(id, { from: 'rater-signed', to: 'with-senior-rater' })).resolves.toMatchObject(
			{ moved: true, entry: { workflowStatus: 'with-senior-rater' } }
		);
		await expect(ratingScheme.transition(id, { from: 'with-senior-rater', to: 'rater-signed' })).resolves.toMatchObject(
			{ moved: true, entry: { workflowStatus: 'rater-signed' } }
		);
	});

	it('jumps back several steps and into Command Review', async () => {
		const { operatorRatingScheme: ratingScheme, id } = await at('sm-signed');

		await ratingScheme.transition(id, { from: 'sm-signed', to: 'drafting' });
		await expect(ratingScheme.transition(id, { from: 'drafting', to: 'command-review' })).resolves.toMatchObject({
			moved: true,
			entry: { workflowStatus: 'command-review' }
		});
	});

	it('refuses an intermediate rater or reviewer step the entry has nobody for', async () => {
		const { operatorRatingScheme: ratingScheme, id, stored } = await at('sr-signed');

		for (const to of ['with-intermediate-rater', 'ir-signed', 'with-reviewer', 'reviewer-signed'] as const) {
			await expect(ratingScheme.transition(id, { from: 'sr-signed', to })).rejects.toMatchObject({
				status: 409,
				message: EVALUATION_MOVED
			});
		}
		expect((await stored(id))?.workflow_status).toBe('sr-signed');
	});

	it('jumps to a reviewer step when the entry has a reviewer', async () => {
		const { operatorRatingScheme: ratingScheme, id } = await at('drafting', { reviewer_name: 'COL Reviewer' });

		await expect(ratingScheme.transition(id, { from: 'drafting', to: 'reviewer-signed' })).resolves.toMatchObject({
			moved: true,
			entry: { workflowStatus: 'reviewer-signed' }
		});
	});

	it('stops tracking only from drafting or completed', async () => {
		const midway = await at('with-rater');
		const drafting = await at('drafting');
		const completed = await at('completed');

		await expect(
			midway.operatorRatingScheme.transition(midway.id, { from: 'with-rater', to: null })
		).rejects.toMatchObject({
			status: 409
		});
		expect((await midway.stored(midway.id))?.workflow_status).toBe('with-rater');
		for (const { operatorRatingScheme: ratingScheme, id } of [drafting, completed]) {
			const from = id === drafting.id ? 'drafting' : 'completed';
			await expect(ratingScheme.transition(id, { from, to: null })).resolves.toMatchObject({
				moved: true,
				entry: { workflowStatus: null }
			});
		}
	});

	it('answers a repeated move to the current step without moving it again', async () => {
		const { operatorRatingScheme: ratingScheme, id, stored } = await at('completed');
		const before = await stored(id);

		await expect(ratingScheme.transition(id, { from: 'with-rater', to: 'completed' })).resolves.toMatchObject({
			moved: false,
			entry: { workflowStatus: 'completed', updated_at: before?.updated_at }
		});
	});

	it('refuses a move from a step the entry has already left', async () => {
		const { operatorRatingScheme: ratingScheme, id, stored } = await at('with-rater');

		await expect(ratingScheme.transition(id, { from: 'drafting', to: 'rater-signed' })).rejects.toMatchObject({
			status: 409,
			message: EVALUATION_MOVED
		});
		expect((await stored(id))?.workflow_status).toBe('with-rater');
	});

	it('refuses an unknown step', async () => {
		const { operatorRatingScheme: ratingScheme, id } = await at(null);

		await expect(ratingScheme.transition(id, { from: null, to: 'active' as WorkflowStatus })).rejects.toMatchObject({
			status: 400,
			message: 'Unknown evaluation step'
		});
	});

	it('edits and moves an entry that is off the rating scheme', async () => {
		const { operatorRatingScheme: ratingScheme, id } = await at(null, { archived_at: '2026-05-01T00:00:00Z' });

		const edited = await ratingScheme.update(id, { notes: 'Still tracked' });
		const { entry } = await ratingScheme.transition(id, { from: null, to: 'drafting' });

		expect(edited).toMatchObject({ notes: 'Still tracked' });
		expect(edited?.archivedAt).not.toBeNull();
		expect(entry.workflowStatus).toBe('drafting');
		expect(entry.archivedAt).not.toBeNull();
	});

	it('denies a viewer and hides another Organization', async () => {
		const org = await at(null);
		const other = await at(null);

		await expect(org.viewerRatingScheme.transition(org.id, { from: null, to: 'drafting' })).rejects.toMatchObject({
			status: 403
		});
		await expect(org.operatorRatingScheme.transition(other.id, { from: null, to: 'drafting' })).rejects.toMatchObject({
			status: 404
		});
		expect((await other.stored(other.id))?.workflow_status).toBeNull();
	});
});

describe('Rating Scheme archiving in Postgres', () => {
	it('takes an entry off the rating scheme and back at any step, once per request', async () => {
		const org = await ratingSchemeOrganization();
		const id = await org.seedOne({ workflow_status: 'completed' });

		const archived = await org.operatorRatingScheme.setArchived(id, true);
		const repeated = await org.operatorRatingScheme.setArchived(id, true);
		const restored = await org.operatorRatingScheme.setArchived(id, false);

		expect(archived).toMatchObject({ changed: true, entry: { workflowStatus: 'completed' } });
		expect(archived.entry.archivedAt).not.toBeNull();
		expect(repeated).toEqual({ changed: false, entry: archived.entry });
		expect(restored).toMatchObject({ changed: true, entry: { workflowStatus: 'completed', archivedAt: null } });
	});

	it('denies a viewer and answers 404 for another Organization', async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		const id = await org.seedOne();

		await expect(org.viewerRatingScheme.setArchived(id, true)).rejects.toMatchObject({ status: 403 });
		await expect(org.operatorRatingScheme.setArchived(await other.seedOne(), true)).rejects.toMatchObject({
			status: 404
		});
		expect((await org.stored(id))?.archived_at).toBeNull();
	});
});

describe('Rating Scheme change of rater in Postgres', () => {
	it('completes the evaluation as a Change of Rater report and opens an annual one for the new rater', async () => {
		const org = await ratingSchemeOrganization();
		const id = await org.seedOne({ workflow_status: 'with-rater' });

		const { entry, successor } = await org.operatorRatingScheme.changeRater(id, {
			changeDate: '2026-06-30',
			raterPersonId: null,
			raterName: 'SSG New'
		});

		expect(entry).toMatchObject({
			id,
			ratingPeriodEnd: '2026-06-30',
			reportType: 'CR',
			workflowStatus: 'completed',
			raterName: 'SSG Current',
			notes: 'Keep with the closed report'
		});
		expect(entry.archivedAt).not.toBeNull();
		expect(successor).toMatchObject({
			ratedPersonId: org.ratedPersonId,
			evalType: 'NCOER',
			raterName: 'SSG New',
			raterPersonId: null,
			seniorRaterName: 'MSG Senior',
			ratingPeriodStart: '2026-07-01',
			ratingPeriodEnd: '2027-06-30',
			reportType: 'AN',
			workflowStatus: null,
			archivedAt: null,
			notes: null
		});
	});

	it('returns the successor it opened when the same change is sent again, and opens no second one', async () => {
		const org = await ratingSchemeOrganization();
		const id = await org.seedOne();
		const change = { changeDate: '2026-06-30', raterPersonId: null, raterName: 'SSG New' };

		const first = await org.operatorRatingScheme.changeRater(id, change);
		const repeated = await org.operatorRatingScheme.changeRater(id, { ...change, raterName: ' ssg new ' });
		const different = await org.operatorRatingScheme.changeRater(id, { ...change, raterName: 'SSG Other' });

		expect(repeated.successor).toEqual(first.successor);
		expect(different.successor).toBeNull();
		expect(await org.count()).toBe(2);
	});

	it('refuses an open evaluation that is off the rating scheme', async () => {
		const org = await ratingSchemeOrganization();
		const id = await org.seedOne({ workflow_status: 'with-rater', archived_at: '2026-05-01T00:00:00Z' });

		await expect(
			org.operatorRatingScheme.changeRater(id, { changeDate: '2026-06-30', raterPersonId: null, raterName: 'SSG New' })
		).rejects.toMatchObject({ status: 409, message: EVALUATION_MOVED });
		expect(await org.stored(id)).toMatchObject({ workflow_status: 'with-rater', report_type: 'AN' });
		expect(await org.count()).toBe(1);
	});

	it('refuses the current rater and a date outside the rating period, and writes nothing', async () => {
		const org = await ratingSchemeOrganization();
		const id = await org.seedOne();

		await expect(
			org.operatorRatingScheme.changeRater(id, {
				changeDate: '2026-06-30',
				raterPersonId: null,
				raterName: ' ssg current '
			})
		).rejects.toMatchObject({ status: 400, message: "The new rater is already this evaluation's rater" });
		await expect(
			org.operatorRatingScheme.changeRater(id, { changeDate: '2027-01-01', raterPersonId: null, raterName: 'SSG New' })
		).rejects.toMatchObject({
			status: 400,
			message: 'The last day with the current rater must fall within the rating period'
		});
		expect(await org.count()).toBe(1);
	});

	it('refuses a new rater from another Organization and writes nothing', async () => {
		const org = await ratingSchemeOrganization();
		const other = await ratingSchemeOrganization();
		const id = await org.seedOne();

		await expect(
			org.operatorRatingScheme.changeRater(id, {
				changeDate: '2026-06-30',
				raterPersonId: other.ratedPersonId,
				raterName: null
			})
		).rejects.toMatchObject({ status: 400 });
		expect(await org.stored(id)).toMatchObject({ report_type: 'AN', workflow_status: null });
		expect(await org.count()).toBe(1);
	});

	it('denies a viewer', async () => {
		const org = await ratingSchemeOrganization();
		const id = await org.seedOne();

		await expect(
			org.viewerRatingScheme.changeRater(id, { changeDate: '2026-06-30', raterPersonId: null, raterName: 'SSG New' })
		).rejects.toMatchObject({ status: 403 });
		expect(await org.count()).toBe(1);
	});
});
