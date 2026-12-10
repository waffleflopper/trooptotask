import { describe, expect, it } from 'vitest';
import { catalogSentence } from './catalog';

function sentence(action: string, recordLabel: string, resourceType: string): string {
	return catalogSentence(
		{ action, recordLabel, subjectLabel: null, details: { resourceType } },
		{ loggedOn: '2026-12-01' }
	)!;
}

describe('deletion request audit sentences', () => {
	it.each(['SPC Doe, Jane', 'Archive SPC Doe, Jane'])(
		'says archive once for a personnel request stored as %s',
		(stored) => {
			for (const [action, verb] of [
				['deletion_request.created', 'Requested'],
				['deletion_request.approved', 'Approved'],
				['deletion_request.denied', 'Denied'],
				['deletion_request.cancelled', 'Cancelled']
			] as const) {
				const text = sentence(action, stored, 'personnel');
				expect(text.startsWith(verb)).toBe(true);
				expect(text.match(/archive/gi)).toHaveLength(1);
				expect(text).toContain('SPC Doe, Jane');
			}
		}
	);

	it('names the record of a deletion request unchanged', () => {
		const text = sentence('deletion_request.approved', 'Training type Range qualification', 'training_type');
		expect(text).toContain('Training type Range qualification');
		expect(text).toContain('deletion');
	});
});
