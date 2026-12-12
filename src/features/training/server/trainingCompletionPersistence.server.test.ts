import { describe, expect, it } from 'vitest';
import { createSupabaseTrainingCompletionPersistence } from './trainingCompletionPersistence.server';
import { trainingProvider } from './test-support/trainingProvider.server';

const ORG = 'org-a';

function row(id: string) {
	return {
		id,
		organization_id: ORG,
		personnel_id: 'person-a',
		training_type_id: 'type-a',
		completion_date: '2026-06-01',
		expiration_date: '2027-06-01'
	};
}

describe('Training completion bulk reads', () => {
	it('refuses a partial result after a later page fails', async () => {
		const provider = trainingProvider({
			personnel_trainings: Array.from({ length: 1001 }, (_, index) => row(`r-${String(index).padStart(4, '0')}`))
		});
		const completions = createSupabaseTrainingCompletionPersistence(provider.client, ORG);
		provider.state.failure = ({ offset }) =>
			offset === 1000 ? { code: '42501', message: 'Training read denied', status: 403 } : null;

		await expect(completions.listReadinessCompletions({ personnelIds: ['person-a'] })).rejects.toThrow(
			'Training read denied'
		);
	});
});
