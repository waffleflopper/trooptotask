import { personShortName } from '$lib/domain/personName';
import type { z } from 'zod';
import { POLICY_ACTION_CATALOG, type FeatureLanePolicyAction, type PolicyResource } from '$lib/access/policyEvaluator';
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
import type { PolicyAuditSink } from '$lib/access/policyAuditSink';
import type { PersonnelRatingSchemeRosterPort, PersonnelWriteSubject } from '$features/personnel/contracts';
import type {
	RatingSchemeArchiveResult,
	RatingSchemePersistence,
	RatingSchemeRaterChangeResult,
	RatingSchemeTransition,
	RatingSchemeWriteReference,
	SavedRatingSchemeEntry
} from '../contracts';
import {
	ratingSchemeArchiveSchema,
	ratingSchemeEntryCreateSchema,
	ratingSchemeEntryUpdateSchema,
	ratingSchemeRaterChangeSchema,
	ratingSchemeTransitionSchema
} from './ratingSchemeEntryMapping.server';
import { validateUUID } from '$lib/server/validation';
import { policyResourceForGroup, requireFeaturePolicy, requireGovernancePolicy } from '$lib/access/index.server';
import { RequestFailure } from '$lib/errors';
import { issueMessage } from '$lib/utils/inputSchemas';
import { evaluateChange } from '../utils/ratingSchemeEntryRules';
import { CHAIN_ROLE_FIELDS, describeChainProblem, findChainProblems, isOpenEvaluation } from '../utils/ratingChain';

export { ratingSchemeEntryCreateSchema, ratingSchemeEntryUpdateSchema } from './ratingSchemeEntryMapping.server';

export interface RatingSchemeEntryWriteContext {
	readonly auth: OrganizationAccessGrant;
	readonly audit: PolicyAuditSink;
	readonly ratingScheme: Pick<
		RatingSchemePersistence,
		| 'findWriteReference'
		| 'listWorkspace'
		| 'create'
		| 'update'
		| 'delete'
		| 'transition'
		| 'changeRater'
		| 'setArchived'
	>;
	readonly personnelRatingSchemeRoster?: Pick<
		PersonnelRatingSchemeRosterPort,
		'findRatedPersonForWrite' | 'findEvaluatorSubjects'
	>;
}

export interface RatingSchemeEntryDeleteContext extends RatingSchemeEntryWriteContext {
	readonly notifyRatingSchemeEntryDeleted: () => Promise<void>;
}

const AUDIT_RESOURCE = 'rating_scheme';

function parseEntryInput<T>(schema: z.ZodType<T>, data: Record<string, unknown>): T {
	const result = schema.safeParse(data);
	if (!result.success) throw new RequestFailure(400, issueMessage(result.error));
	return result.data;
}

async function ratedPersonForWrite(
	ctx: RatingSchemeEntryWriteContext,
	personnelId: string,
	denialAction: FeatureLanePolicyAction
): Promise<PersonnelWriteSubject> {
	if (!ctx.personnelRatingSchemeRoster) throw new Error('Personnel Rating Scheme roster provider unavailable');
	const person = await ctx.personnelRatingSchemeRoster.findRatedPersonForWrite(ctx.auth, personnelId);
	if (!person) {
		await requireFeaturePolicy(ctx, denialAction, { kind: 'organization' }, AUDIT_RESOURCE, personnelId);
		throw new RequestFailure(404, 'Rated person not found');
	}
	return person;
}

async function policyResourceForRatedPerson(
	ctx: RatingSchemeEntryWriteContext,
	personnelId: string,
	denialAction: FeatureLanePolicyAction = POLICY_ACTION_CATALOG.ratingScheme.updateEntries
): Promise<PolicyResource> {
	return policyResourceForGroup((await ratedPersonForWrite(ctx, personnelId, denialAction)).groupId);
}

async function findRatingSchemeEntry(
	ctx: RatingSchemeEntryWriteContext,
	id: string
): Promise<RatingSchemeWriteReference> {
	const entry = await ctx.ratingScheme.findWriteReference(id);
	if (!entry) throw new RequestFailure(404, 'Rating Scheme entry not found');
	return entry;
}

async function requireValidEvaluation(
	ctx: RatingSchemeEntryWriteContext,
	{ entry, roles, newEvaluatorIds, problems }: ReturnType<typeof evaluateChange>,
	entryId?: string
): Promise<void> {
	if (problems.length)
		throw new RequestFailure(400, [...new Set(problems.map((problem) => problem.message))].join('; '));
	const raters = roles.flatMap((role) => entry[CHAIN_ROLE_FIELDS[role]] ?? []);
	if (!raters.length) return;
	const invalidReference = 'Evaluators must belong to this Unit';
	if (!newEvaluatorIds.every(validateUUID)) throw new RequestFailure(400, invalidReference);
	const roster = ctx.personnelRatingSchemeRoster;
	if (!roster) throw new Error('Personnel Rating Scheme roster provider unavailable');
	const [entries, ranked] = await Promise.all([
		ctx.ratingScheme.listWorkspace(),
		roster.findEvaluatorSubjects(ctx.auth, [entry.ratedPersonId, ...raters])
	]);
	if (!newEvaluatorIds.every((id) => ranked.has(id))) throw new RequestFailure(400, invalidReference);
	const saved = entries.find((row) => row.id === entryId);
	if (saved && !isOpenEvaluation(saved)) return;
	const others = entries.filter((row) => isOpenEvaluation(row) && row.id !== entryId);
	const [problem] = findChainProblems(entry, others, roles, (id) => ranked.get(id)?.rank);
	if (!problem) return;
	if (problem.kind === 'loop') {
		const missing = problem.people.filter((id) => !ranked.has(id));
		if (missing.length) {
			const extra = await roster.findEvaluatorSubjects(ctx.auth, missing);
			for (const [id, person] of extra) ranked.set(id, person);
		}
	}
	throw new RequestFailure(
		400,
		describeChainProblem(problem, (id) => ranked.get(id), true)
	);
}

async function requireRatingSchemeUpdatePolicy(
	ctx: RatingSchemeEntryWriteContext,
	resource: PolicyResource,
	resourceId?: string
): Promise<void> {
	await requireFeaturePolicy(
		ctx,
		POLICY_ACTION_CATALOG.ratingScheme.updateEntries,
		resource,
		AUDIT_RESOURCE,
		resourceId
	);
}

async function requireRatingSchemeEntryDeletionRequestPolicy(
	ctx: RatingSchemeEntryWriteContext,
	id: string
): Promise<void> {
	await requireFeaturePolicy(
		ctx,
		POLICY_ACTION_CATALOG.ratingScheme.requestEntryDeletion,
		await policyResourceForRatedPerson(
			ctx,
			(await findRatingSchemeEntry(ctx, id)).ratedPersonId,
			POLICY_ACTION_CATALOG.ratingScheme.requestEntryDeletion
		),
		AUDIT_RESOURCE,
		id
	);
}

export async function createRatingSchemeEntry(
	ctx: RatingSchemeEntryWriteContext,
	data: Record<string, unknown>
): Promise<SavedRatingSchemeEntry> {
	const validated = parseEntryInput(ratingSchemeEntryCreateSchema, data);
	await requireRatingSchemeUpdatePolicy(ctx, await policyResourceForRatedPerson(ctx, validated.ratedPersonId));

	await requireValidEvaluation(ctx, evaluateChange({ kind: 'create', values: validated }));
	return ctx.ratingScheme.create(validated);
}

export async function updateRatingSchemeEntry(
	ctx: RatingSchemeEntryWriteContext,
	data: Record<string, unknown>
): Promise<SavedRatingSchemeEntry> {
	const { id, ...validated } = parseEntryInput(ratingSchemeEntryUpdateSchema, data);

	const current = await findRatingSchemeEntry(ctx, id);
	await requireRatingSchemeUpdatePolicy(ctx, await policyResourceForRatedPerson(ctx, current.ratedPersonId), id);
	const change = evaluateChange({ kind: 'edit', saved: current, values: validated });
	if (change.ratedPersonChanged) {
		await requireRatingSchemeUpdatePolicy(ctx, await policyResourceForRatedPerson(ctx, change.entry.ratedPersonId), id);
	}
	await requireValidEvaluation(ctx, change, id);
	const entry = await ctx.ratingScheme.update(id, validated);
	if (!entry) throw new RequestFailure(404, 'Rating Scheme entry not found');

	return entry;
}

async function requireEntryUpdatePolicy(
	ctx: RatingSchemeEntryWriteContext,
	id: string
): Promise<RatingSchemeWriteReference> {
	if (!validateUUID(id)) throw new RequestFailure(404, 'Rating Scheme entry not found');
	const current = await findRatingSchemeEntry(ctx, id);
	await requireRatingSchemeUpdatePolicy(ctx, await policyResourceForRatedPerson(ctx, current.ratedPersonId), id);
	return current;
}

export async function transitionRatingSchemeEntry(
	ctx: RatingSchemeEntryWriteContext,
	id: string,
	data: Record<string, unknown>
): Promise<RatingSchemeTransition> {
	const move = parseEntryInput(ratingSchemeTransitionSchema, data);
	await requireEntryUpdatePolicy(ctx, id);
	return ctx.ratingScheme.transition(id, move);
}

export async function setRatingSchemeEntryArchived(
	ctx: RatingSchemeEntryWriteContext,
	id: string,
	data: Record<string, unknown>
): Promise<RatingSchemeArchiveResult> {
	const { archived } = parseEntryInput(ratingSchemeArchiveSchema, data);
	await requireEntryUpdatePolicy(ctx, id);
	return ctx.ratingScheme.setArchived(id, archived);
}

export async function changeRatingSchemeRater(
	ctx: RatingSchemeEntryWriteContext,
	id: string,
	data: Record<string, unknown>
): Promise<RatingSchemeRaterChangeResult> {
	const change = parseEntryInput(ratingSchemeRaterChangeSchema, data);
	const current = await requireEntryUpdatePolicy(ctx, id);
	await requireValidEvaluation(
		ctx,
		evaluateChange({ kind: 'changeRater', saved: current, values: { raterPersonId: change.raterPersonId } }),
		id
	);
	return ctx.ratingScheme.changeRater(id, change);
}

export async function removeRatingSchemeEntry(
	ctx: RatingSchemeEntryDeleteContext,
	id: string
): Promise<{ requiresApproval: true } | void> {
	await requireRatingSchemeEntryDeletionRequestPolicy(ctx, id);

	if (!ctx.auth.isPrivileged) {
		return { requiresApproval: true };
	}

	await requireGovernancePolicy(ctx, POLICY_ACTION_CATALOG.organization.deleteRatingSchemeEntry);

	await ctx.ratingScheme.delete(id);

	await ctx.notifyRatingSchemeEntryDeleted();
}

export async function describeRatingSchemeEntryDeletionRequest(
	ctx: RatingSchemeEntryWriteContext,
	id: string
): Promise<{ description: string; url: string }> {
	const action = POLICY_ACTION_CATALOG.ratingScheme.requestEntryDeletion;
	const { ratedPersonId } = await findRatingSchemeEntry(ctx, id);
	const person = await ratedPersonForWrite(ctx, ratedPersonId, action);
	await requireFeaturePolicy(ctx, action, policyResourceForGroup(person.groupId), AUDIT_RESOURCE, id);
	return {
		description: `Rating scheme entry for ${personShortName(person)}`,
		url: `/org/${ctx.auth.orgId}/evals`
	};
}
