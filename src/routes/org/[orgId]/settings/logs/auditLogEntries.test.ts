import { describe, expect, it } from 'vitest';
import { auditSentence } from './auditLogEntries';

describe('deletion request log sentences', () => {
	it.each(['SPC Doe, Jane', 'Archive SPC Doe, Jane'])(
		'says archive once for a personnel request stored as %s',
		(stored) => {
			for (const [action, verb] of [
				['deletion_request.created', 'Requested'],
				['deletion_request.approved', 'Approved'],
				['deletion_request.denied', 'Denied']
			] as const) {
				const text = auditSentence(action, { subject_type: 'personnel', subject_label: stored });
				expect(text.startsWith(verb)).toBe(true);
				expect(text.match(/archive/gi)).toHaveLength(1);
				expect(text).toContain('SPC Doe, Jane');
			}
		}
	);

	it('still names a deletion request subject', () => {
		const text = auditSentence('deletion_request.approved', {
			subject_type: 'training_type',
			subject_label: 'Training type Range qualification'
		});
		expect(text).toContain('Training type Range qualification');
	});
});
