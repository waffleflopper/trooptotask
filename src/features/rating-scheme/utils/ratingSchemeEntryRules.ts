import type { RatingSchemeCreateValues, RatingSchemePatchValues, RatingSchemeWriteReference } from '../contracts';
import { CHAIN_ROLES, CHAIN_ROLE_FIELDS, type ChainRole } from './ratingChain';

export type RatingSchemeRuleField = 'rater' | 'intermediateRater' | 'seniorRater' | 'ratingPeriodEnd';

export interface RatingSchemeRuleProblem {
	field: RatingSchemeRuleField;
	message: string;
}

export interface RatingSchemeRuleInput {
	ratedPersonId?: string | null;
	raterPersonId?: string | null;
	intermediateRaterPersonId?: string | null;
	seniorRaterPersonId?: string | null;
	ratingPeriodStart?: string | null;
	ratingPeriodEnd?: string | null;
}

export const SELF_RATING_MESSAGES = {
	rater: 'The rated Soldier cannot be their own rater',
	intermediateRater: 'The rated Soldier cannot be their own intermediate rater',
	seniorRater: 'The rated Soldier cannot be their own senior rater'
} as const;
export const SELF_RATING_ANY_MESSAGE =
	'The rated Soldier cannot be their own rater, intermediate rater or senior rater';
export const PERIOD_ORDER_MESSAGE = 'The rating period cannot end before it starts';

const SELF_RATING_FIELDS = [
	['rater', 'raterPersonId'],
	['intermediateRater', 'intermediateRaterPersonId'],
	['seniorRater', 'seniorRaterPersonId']
] as const;

function samePerson(a: string | null | undefined, b: string | null | undefined): boolean {
	return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

export function ratingSchemeRuleProblems(entry: RatingSchemeRuleInput): RatingSchemeRuleProblem[] {
	const problems: RatingSchemeRuleProblem[] = [];
	for (const [field, key] of SELF_RATING_FIELDS) {
		if (samePerson(entry[key], entry.ratedPersonId)) problems.push({ field, message: SELF_RATING_MESSAGES[field] });
	}
	if (entry.ratingPeriodStart && entry.ratingPeriodEnd && entry.ratingPeriodEnd < entry.ratingPeriodStart) {
		problems.push({ field: 'ratingPeriodEnd', message: PERIOD_ORDER_MESSAGE });
	}
	return problems;
}

type EvaluationChange =
	| { kind: 'create'; values: RatingSchemeCreateValues }
	| { kind: 'edit'; saved: RatingSchemeWriteReference; values: RatingSchemePatchValues }
	| { kind: 'changeRater'; saved: RatingSchemeWriteReference; values: { raterPersonId: string | null } };

export function evaluateChange(change: EvaluationChange) {
	const saved = change.kind === 'create' ? null : change.saved;
	const patch: RatingSchemePatchValues = change.values;
	const ratedPersonId = (
		change.kind === 'create' ? change.values.ratedPersonId : (patch.ratedPersonId ?? change.saved.ratedPersonId)
	).toLowerCase();
	const ratedPersonChanged = ratedPersonId !== saved?.ratedPersonId.toLowerCase();
	const person = (role: ChainRole) => {
		const key = CHAIN_ROLE_FIELDS[role];
		const id = patch[key] === undefined ? saved?.[key] : patch[key];
		return id?.toLowerCase() || null;
	};
	const entry = {
		ratedPersonId,
		raterPersonId: person('rater'),
		intermediateRaterPersonId: person('intermediateRater'),
		seniorRaterPersonId: person('seniorRater'),
		reviewerPersonId: person('reviewer'),
		ratingPeriodStart: patch.ratingPeriodStart ?? saved?.ratingPeriodStart,
		ratingPeriodEnd: patch.ratingPeriodEnd ?? saved?.ratingPeriodEnd
	};
	// A different Soldier changes every rating relationship, but only new IDs need membership checks.
	const newEvaluatorIds: string[] = [];
	const roles: ChainRole[] = [];
	for (const role of CHAIN_ROLES) {
		const key = CHAIN_ROLE_FIELDS[role];
		const id = entry[key];
		const changed = id !== (saved?.[key]?.toLowerCase() ?? null);
		if (changed && id) newEvaluatorIds.push(id);
		if (change.kind === 'changeRater' ? role === 'rater' : ratedPersonChanged || changed) roles.push(role);
	}
	const problems = ratingSchemeRuleProblems(entry).filter(({ field }) => {
		if (field !== 'ratingPeriodEnd') return roles.includes(field);
		return entry.ratingPeriodStart !== saved?.ratingPeriodStart || entry.ratingPeriodEnd !== saved?.ratingPeriodEnd;
	});
	return { entry, ratedPersonChanged, roles, newEvaluatorIds, problems };
}

export function ratingRuleViolationMessage(error: { code?: string; message: string }): string | null {
	if (error.code !== '23514') return null;
	if (error.message === PERIOD_ORDER_MESSAGE) return PERIOD_ORDER_MESSAGE;
	if (error.message === SELF_RATING_ANY_MESSAGE) return SELF_RATING_ANY_MESSAGE;
	return null;
}
