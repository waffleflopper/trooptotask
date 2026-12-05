import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseFeedbackInboxReader } from './feedbackInbox.server';

const stored = (id: string, userId: string) => ({
	id,
	user_id: userId,
	user_email: `${userId}@example.test`,
	category: 'bug',
	message: 'It will not save',
	page_url: null,
	page_section: 'Calendar',
	organization_name: 'HHC, 1-8 CAV',
	status: 'new',
	created_at: '2026-10-20T08:00:00Z',
	updated_at: '2026-10-20T08:00:00Z'
});

describe('feedback inbox submitter names', () => {
	it('requests the most recently active open threads before limiting the page', async () => {
		const requests: URL[] = [];
		const reader = createSupabaseFeedbackInboxReader(
			createClient('http://provider.example.test', 'synthetic-key', {
				auth: { persistSession: false, autoRefreshToken: false },
				global: {
					fetch: async (input) => {
						const url = new URL(String(input));
						if (url.pathname.endsWith('/user_profiles')) return Response.json([]);
						requests.push(url);
						return Response.json([stored('older-replied', 'u1'), stored('new-submission', 'u2')], {
							headers: { 'content-range': '0-1/51' }
						});
					}
				}
			})
		);

		const page = await reader.readOpen({ limit: 50 });

		expect(page.rows.map((row) => row.id)).toEqual(['older-replied', 'new-submission']);
		expect(page.count).toBe(51);
		expect(requests[0].searchParams.get('status')).toBe('in.(new,reviewed)');
		expect(requests[0].searchParams.get('order')).toBe('updated_at.desc,id.desc');
		expect(requests[0].searchParams.get('limit')).toBe('50');
	});
});
