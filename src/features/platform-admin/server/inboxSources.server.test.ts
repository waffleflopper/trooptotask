import type { SupabaseClient } from '$lib/server/database';
import { describe, expect, it, vi } from 'vitest';
import type { AccessRequestInboxRow, IdentityAccessRequestInboxReader } from '$features/identity/index.server';
import type { FeedbackInboxReader, FeedbackInboxRow } from '$features/feedback/index.server';
import {
	countOpenInboxItems,
	createAccessRequestInboxSource,
	createFeedbackInboxSource,
	readInboxSources,
	type InboxSources
} from './inboxSources.server';

const request: AccessRequestInboxRow = {
	id: '11111111-1111-4111-8111-111111111111',
	name: 'Sam Rivera',
	email: 'sam@example.test',
	reason: '1SG, B Co',
	heard_about: null,
	heard_about_details: null,
	status: 'pending',
	created_at: '2026-10-29T08:00:00Z',
	reviewed_at: null
};
const feedback: FeedbackInboxRow = {
	id: '22222222-2222-4222-8222-222222222222',
	user_id: '33333333-3333-4333-8333-333333333333',
	user_email: 'member@example.test',
	submitter_name: 'CPT Oduya',
	category: 'bug',
	message: 'The roster will not load\nSecond line with detail',
	page_url: '/org/alpha/personnel',
	page_section: null,
	organization_name: 'Alpha',
	status: 'resolved',
	created_at: '2026-10-20T08:00:00Z',
	updated_at: '2026-10-28T09:00:00Z'
};

function accessRequestReader(overrides: Partial<IdentityAccessRequestInboxReader> = {}) {
	return {
		readOpen: vi.fn(async () => ({ rows: [request], count: 1 })),
		readClosed: vi.fn(async () => ({ rows: [], count: 0 })),
		get: vi.fn(async () => request),
		accountExists: vi.fn(async () => false),
		...overrides
	} satisfies IdentityAccessRequestInboxReader;
}

function feedbackReader(overrides: Partial<FeedbackInboxReader> = {}) {
	return {
		readOpen: vi.fn(async () => ({ rows: [], count: 0 })),
		readClosed: vi.fn(async () => ({ rows: [feedback], count: 1 })),
		get: vi.fn(async () => feedback),
		close: vi.fn(async () => true),
		...overrides
	} satisfies FeedbackInboxReader;
}

const noOrganizations = {
	from: () => ({
		select: () => ({ ilike: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) })
	})
} as unknown as SupabaseClient;

describe('Inbox sources', () => {
	it('reports a failed source as its own error, never as an empty list', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const sources: InboxSources = {
			setupEmailFailed: {
				read: async () => ({ items: [], count: 0 }),
				countOpen: async () => 0,
				detail: async () => null
			},
			accessRequest: createAccessRequestInboxSource(
				accessRequestReader({
					readOpen: async () => {
						throw new Error('database unavailable');
					}
				}),
				noOrganizations
			),
			feedback: createFeedbackInboxSource(feedbackReader({ readOpen: async () => ({ rows: [], count: 0 }) }))
		};

		const results = readInboxSources(sources, 'open');

		await expect(results.accessRequest).resolves.toEqual({ status: 'error' });
		await expect(results.feedback).resolves.toEqual({ status: 'ok', count: 0, items: [] });
	});

	it('counts every open item for the navigation, and gives no count when a kind cannot be counted', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const counted: InboxSources = {
			setupEmailFailed: {
				read: async () => ({ items: [], count: 0 }),
				countOpen: async () => 0,
				detail: async () => null
			},
			accessRequest: createAccessRequestInboxSource(
				accessRequestReader({ readOpen: async () => ({ rows: [], count: 3 }) }),
				noOrganizations
			),
			feedback: createFeedbackInboxSource(feedbackReader({ readOpen: async () => ({ rows: [], count: 4 }) }))
		};
		const failing: InboxSources = {
			...counted,
			feedback: createFeedbackInboxSource(
				feedbackReader({
					readOpen: async () => {
						throw new Error('database unavailable');
					}
				})
			)
		};

		await expect(countOpenInboxItems(counted)).resolves.toBe(7);
		await expect(countOpenInboxItems(failing)).resolves.toBeNull();
	});
});
