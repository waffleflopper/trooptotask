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

/**
 * Rules every Rating Scheme entry follows: the rated Soldier is none of their own raters, and the rating period does not
 * end before it starts. The same two rules are CHECK constraints on rating_scheme_entries. The entry form, the create
 * and update schemas and the rater change all read this one function. A field that is missing or empty cannot break a rule.
 */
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

/** The message for a database refusal of one of the two rules, or null for any other error. */
export function ratingRuleViolationMessage(error: { code?: string; message: string }): string | null {
	if (error.code !== '23514') return null;
	if (error.message.includes('rating_scheme_entries_period_order_check')) return PERIOD_ORDER_MESSAGE;
	if (error.message.includes('rating_scheme_entries_no_self_rating_check')) return SELF_RATING_ANY_MESSAGE;
	return null;
}
