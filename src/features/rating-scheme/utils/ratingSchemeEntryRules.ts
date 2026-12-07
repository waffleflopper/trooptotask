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
 * end before it starts. The same two rules are enforced by a trigger on rating_scheme_entries that checks a write's own
 * columns. The entry form, the create and update schemas and the rater change all read this one function. A field that
 * is missing or empty cannot break a rule.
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

const RULE_COLUMNS: Record<RatingSchemeRuleField, readonly (keyof RatingSchemeRuleInput)[]> = {
	rater: ['ratedPersonId', 'raterPersonId'],
	intermediateRater: ['ratedPersonId', 'intermediateRaterPersonId'],
	seniorRater: ['ratedPersonId', 'seniorRaterPersonId'],
	ratingPeriodEnd: ['ratingPeriodStart', 'ratingPeriodEnd']
};

export function ratingSchemeEditProblems(
	saved: RatingSchemeRuleInput,
	edited: RatingSchemeRuleInput
): RatingSchemeRuleProblem[] {
	return ratingSchemeRuleProblems(edited).filter(({ field }) =>
		RULE_COLUMNS[field].some((column) => saved[column]?.toLowerCase() !== edited[column]?.toLowerCase())
	);
}

/** The message for a database refusal of one of the two rules, or null for any other error. */
export function ratingRuleViolationMessage(error: { code?: string; message: string }): string | null {
	if (error.code !== '23514') return null;
	if (error.message === PERIOD_ORDER_MESSAGE) return PERIOD_ORDER_MESSAGE;
	if (error.message === SELF_RATING_ANY_MESSAGE) return SELF_RATING_ANY_MESSAGE;
	return null;
}
