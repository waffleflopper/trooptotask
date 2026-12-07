import { fail } from '$lib/errors';
import { ratingRuleViolationMessage } from '../utils/ratingSchemeEntryRules';

export const EVALUATION_GONE = 'Rating Scheme entry not found';
export const EVALUATION_MOVED = 'This evaluation has changed since you opened it. Refresh it and try again.';
const EVALUATION_DENIED = 'You do not have permission to update this evaluation';
const EVALUATOR_OUTSIDE = 'Evaluators must belong to this Organization';

/** Refuses with a 400 when the database rejected a Rating Scheme rule, so a write that slipped past the server check is not a 500. */
export function ratingRuleFailure(error: { code?: string; message: string }): void {
	const message = ratingRuleViolationMessage(error);
	if (message) fail(400, message);
}

export function lifecycleFailure(error: { code?: string; message: string }): never {
	ratingRuleFailure(error);
	switch (error.code) {
		case '42501':
			return fail(403, EVALUATION_DENIED);
		case '55000':
			return fail(409, EVALUATION_MOVED);
		case 'P0002':
			return fail(404, EVALUATION_GONE);
		case '23503':
			return fail(400, EVALUATOR_OUTSIDE);
		case '22023':
			return fail(400, error.message);
		default:
			throw new Error(error.message);
	}
}
