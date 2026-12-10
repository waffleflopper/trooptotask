import { personShortName } from '$lib/domain/personName';
import type { z } from 'zod';
import { POLICY_ACTION_CATALOG, type FeatureLanePolicyAction, type PolicyResource } from '$lib/access/policyEvaluator';
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
import type { PolicyAuditSink } from '$lib/access/policyAuditSink';
import type { PersonnelRatingSchemeRosterPort, PersonnelWriteSubject } from '$features/personnel/contracts';
import type {
	RatingSchemeArchiveResult,
	RatingSchemePersistence,
	RatingSchemePatchValues,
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
import {
	ratingSchemeEditProblems,
	ratingSchemeRuleProblems,
	type RatingSchemeRuleInput,
	type RatingSchemeRuleProblem
} from '../utils/ratingSchemeEntryRules';
import {
	CHAIN_ROLES,
	CHAIN_ROLE_FIELDS,
	describeChainProblem,
	findChainProblems,
	isOpenEvaluation,
	type ChainRole,
	type RatingChain
} from '../utils/ratingChain';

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
		'findRatedPersonForWrite' | 'hasEvaluatorReferences' | 'findEvaluatorSubjects'
	>;
}

export interface RatingSchemeEntryDeleteContext extends RatingSchemeEntryWriteContext {
	readonly notifyRatingSchemeEntryDeleted: () => Promise<void>;
}

const AUDIT_RESOURCE = 'rating_scheme';
const EMPTY_CHAIN = {
	ratedPersonId: '',
	raterPersonId: null,
	intermediateRaterPersonId: null,
	seniorRaterPersonId: null,
	reviewerPersonId: null
};
const evaluatorFields = Object.values(CHAIN_ROLE_FIELDS);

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

async function requireEvaluatorReferences(
	ctx: RatingSchemeEntryWriteContext,
	patch: RatingSchemePatchValues,
	current?: RatingSchemeWriteReference
): Promise<void> {
	const ids = evaluatorFields.flatMap((field) => {
		const id = patch[field];
		return typeof id === 'string' && id !== '' && id.toLowerCase() !== current?.[field]?.toLowerCase() ? [id] : [];
	});
	if (!ids.length) return;
	if (!ids.every(validateUUID)) {
		throw new RequestFailure(400, 'Evaluators must belong to this Organization');
	}
	if (!ctx.personnelRatingSchemeRoster) throw new Error('Personnel Rating Scheme roster provider unavailable');
	if (!(await ctx.personnelRatingSchemeRoster.hasEvaluatorReferences(ctx.auth, ids))) {
		throw new RequestFailure(400, 'Evaluators must belong to this Organization');
	}
}

function ratingRuleInputAfterEdit(
	current: RatingSchemeWriteReference,
	patch: RatingSchemePatchValues
): RatingSchemeRuleInput {
	const sent = (value: string | null | undefined, saved: string | null): string | null =>
		value === undefined ? saved : value || null;
	return {
		ratedPersonId: patch.ratedPersonId ?? current.ratedPersonId,
		raterPersonId: sent(patch.raterPersonId, current.raterPersonId),
		intermediateRaterPersonId: sent(patch.intermediateRaterPersonId, current.intermediateRaterPersonId),
		seniorRaterPersonId: sent(patch.seniorRaterPersonId, current.seniorRaterPersonId),
		ratingPeriodStart: patch.ratingPeriodStart ?? current.ratingPeriodStart,
		ratingPeriodEnd: patch.ratingPeriodEnd ?? current.ratingPeriodEnd
	};
}

function requireNoRatingProblems(problems: RatingSchemeRuleProblem[]): void {
	if (problems.length)
		throw new RequestFailure(400, [...new Set(problems.map((problem) => problem.message))].join('; '));
}

/** The chain as the save leaves it: the patch over the current chain, empty strings as none. */
function chainAfter(current: RatingChain, patch: RatingSchemePatchValues): RatingChain {
	const person = (value: string | null | undefined, kept: string | null) =>
		value === undefined ? kept : value ? value.toLowerCase() : null;
	return {
		ratedPersonId: person(patch.ratedPersonId, current.ratedPersonId) as string,
		raterPersonId: person(patch.raterPersonId, current.raterPersonId),
		intermediateRaterPersonId: person(patch.intermediateRaterPersonId, current.intermediateRaterPersonId),
		seniorRaterPersonId: person(patch.seniorRaterPersonId, current.seniorRaterPersonId),
		reviewerPersonId: person(patch.reviewerPersonId, current.reviewerPersonId)
	};
}

/** The chain roles a save sets to someone new. A new rated person re-sets every role. */
function editedRoles(patch: RatingSchemePatchValues, current: RatingChain): ChainRole[] {
	const after = chainAfter(current, patch);
	const movedRated = after.ratedPersonId !== current.ratedPersonId.toLowerCase();
	return CHAIN_ROLES.filter((role) => {
		const field = CHAIN_ROLE_FIELDS[role];
		return movedRated || after[field] !== (current[field]?.toLowerCase() ?? null);
	});
}

/**
 * Refuses a loop or a lower-ranked rater in the roles this save sets. A violation the save does not
 * touch stays as it is, and Rating Scheme only warns about it. Archived and completed entries are exempt.
 */
async function requireValidRatingChain(
	ctx: RatingSchemeEntryWriteContext,
	chain: RatingChain,
	roles: readonly ChainRole[],
	entryId?: string
): Promise<void> {
	const raters = roles.flatMap((role) => chain[CHAIN_ROLE_FIELDS[role]] ?? []);
	if (!raters.length) return;
	if (!ctx.personnelRatingSchemeRoster) throw new Error('Personnel Rating Scheme roster provider unavailable');

	const entries = await ctx.ratingScheme.listWorkspace();
	const saved = entries.find((entry) => entry.id === entryId);
	if (saved && !isOpenEvaluation(saved)) return;
	const others = entries.filter((entry) => isOpenEvaluation(entry) && entry.id !== entryId);

	const roster = ctx.personnelRatingSchemeRoster;
	const ranked = await roster.findEvaluatorSubjects(ctx.auth, [chain.ratedPersonId, ...raters]);
	const [problem] = findChainProblems(chain, others, roles, (id) => ranked.get(id)?.rank);
	if (!problem) return;

	const named = problem.kind === 'loop' ? await roster.findEvaluatorSubjects(ctx.auth, problem.people) : ranked;
	throw new RequestFailure(
		400,
		describeChainProblem(problem, (id) => named.get(id), true)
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

	await requireEvaluatorReferences(ctx, validated);
	await requireValidRatingChain(
		ctx,
		chainAfter({ ...EMPTY_CHAIN, ratedPersonId: validated.ratedPersonId }, validated),
		CHAIN_ROLES
	);
	const entry = await ctx.ratingScheme.create(validated);

	return entry;
}

export async function updateRatingSchemeEntry(
	ctx: RatingSchemeEntryWriteContext,
	data: Record<string, unknown>
): Promise<SavedRatingSchemeEntry> {
	const { id, ...validated } = parseEntryInput(ratingSchemeEntryUpdateSchema, data);

	const current = await findRatingSchemeEntry(ctx, id);
	await requireRatingSchemeUpdatePolicy(ctx, await policyResourceForRatedPerson(ctx, current.ratedPersonId), id);
	if (validated.ratedPersonId !== undefined) {
		await requireRatingSchemeUpdatePolicy(ctx, await policyResourceForRatedPerson(ctx, validated.ratedPersonId), id);
	}

	requireNoRatingProblems(ratingSchemeEditProblems(current, ratingRuleInputAfterEdit(current, validated)));
	await requireEvaluatorReferences(ctx, validated, current);
	await requireValidRatingChain(ctx, chainAfter(current, validated), editedRoles(validated, current), id);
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
	requireNoRatingProblems(
		ratingSchemeRuleProblems({ ratedPersonId: current.ratedPersonId, raterPersonId: change.raterPersonId })
	);
	await requireEvaluatorReferences(ctx, { raterPersonId: change.raterPersonId }, current);
	await requireValidRatingChain(ctx, chainAfter(current, { raterPersonId: change.raterPersonId }), ['rater'], id);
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
