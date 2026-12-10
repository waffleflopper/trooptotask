import { describe, expect, it } from 'vitest';
import { PERIOD_ORDER_MESSAGE, SELF_RATING_ANY_MESSAGE } from '../utils/ratingSchemeEntryRules';
import { lifecycleFailure, ratingRuleFailure } from './ratingSchemeLifecycleFailure.server';

describe('lifecycleFailure', () => {
	it.each([
		['42501', 403],
		['55000', 409]
	])('answers a %s refusal with %i', (code, status) => {
		expect(() => lifecycleFailure({ code, message: 'database reason' })).toThrow(expect.objectContaining({ status }));
	});

	it('passes a 22023 reason through to the user and keeps other reasons private', () => {
		expect(() => lifecycleFailure({ code: '22023', message: 'The new rater is already the rater' })).toThrow(
			expect.objectContaining({ message: 'The new rater is already the rater' })
		);
		expect(() => lifecycleFailure({ code: '55000', message: 'internal step detail' })).toThrow(
			expect.not.objectContaining({ message: 'internal step detail' })
		);
	});

	it.each([PERIOD_ORDER_MESSAGE, SELF_RATING_ANY_MESSAGE])(
		'answers the database refusal "%s" with a 400 and the same text',
		(message) => {
			expect(() => ratingRuleFailure({ code: '23514', message })).toThrow(
				expect.objectContaining({ status: 400, message })
			);
			expect(() => lifecycleFailure({ code: '23514', message })).toThrow(
				expect.objectContaining({ status: 400, message })
			);
		}
	);

	it('leaves another check violation, or the rule text under another code, to the generic failure', () => {
		expect(() =>
			ratingRuleFailure({ code: '23514', message: 'new row violates check constraint "other"' })
		).not.toThrow();
		expect(() => ratingRuleFailure({ code: '22000', message: PERIOD_ORDER_MESSAGE })).not.toThrow();
		expect(() => lifecycleFailure({ code: '23514', message: 'new row violates check constraint "other"' })).toThrow(
			expect.not.objectContaining({ status: 400 })
		);
	});
});
