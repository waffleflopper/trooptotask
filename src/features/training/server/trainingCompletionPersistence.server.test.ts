import { createClient } from '@supabase/supabase-js';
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

describe('Training completion corrections', () => {
	const history = {
		id: 'h-1',
		personnel_id: 'person-a',
		training_type_id: 'type-a',
		completion_date: '2025-01-02',
		expiration_date: null,
		notes: 'Fixed',
		certificate_url: null,
		superseded_at: '2026-01-01T00:00:00Z'
	};

	it.each([
		['a history row as the current record', 'current', history],
		['a row missing its supersession', 'history', { ...history, superseded_at: undefined }],
		['a mistyped date', 'history', { ...history, completion_date: 20250102 }],
		['an array', 'history', [history]]
	] as const)('refuses %s', async (_, kind, payload) => {
		const client = createClient('http://127.0.0.1:9', 'synthetic-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: { fetch: async () => Response.json(payload) }
		});
		const completions = createSupabaseTrainingCompletionPersistence(client, ORG);

		await expect(
			completions.correctEntry(kind, 'h-1', { completionDate: '2025-01-02', expirationDate: null, notes: 'Fixed' })
		).rejects.toThrow('Training correction returned an unexpected result');
	});
});
