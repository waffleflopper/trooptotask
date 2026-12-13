import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { createSupabaseOnboardingRetentionSource } from './onboardingRetentionProvider.server';

const cutoff = '2025-10-01T12:00:00.000Z';

describe('Supabase Onboarding retention deletion', () => {
	it('fails complete discovery when a later provider page is unreadable', async () => {
		const client = createClient('http://127.0.0.1:9', 'synthetic-offline-only', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: async (input) =>
					Number(new URL(String(input)).searchParams.get('offset') ?? 0) === 0
						? Response.json(Array.from({ length: 1000 }, (_, index) => ({ id: `packet-${index}` })))
						: Response.json({ code: '42501', message: 'packet discovery unavailable' }, { status: 403 })
			}
		});
		await expect(
			createSupabaseOnboardingRetentionSource(client).listExpired('org-a', 'completed', cutoff)
		).rejects.toThrow('packet discovery unavailable');
	});

	it('returns zero for an empty candidate batch without issuing a mutation', async () => {
		const client = createClient('http://127.0.0.1:9', 'synthetic-offline-only', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: async () => {
					throw new Error('No request is permitted for an empty batch');
				}
			}
		});
		await expect(
			createSupabaseOnboardingRetentionSource(client).deleteExpiredBatch('org-a', 'completed', [], cutoff)
		).resolves.toBe(0);
	});
});
