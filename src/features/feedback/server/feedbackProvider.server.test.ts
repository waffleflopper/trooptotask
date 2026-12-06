import type { SupabaseClient } from '$lib/server/database';
import { describe, expect, it, vi } from 'vitest';
import type { FeedbackExportRow } from './feedbackPorts.server';
import { createSupabaseFeedbackSubmissionStore, listFeedbackExportRows } from './feedbackProvider.server';
import { createFeedbackSubmission } from './feedbackSubmission.server';

function savedFeedback(overrides: Partial<FeedbackExportRow> = {}): FeedbackExportRow {
	return {
		id: 'feedback-1',
		user_id: 'member-a',
		user_email: 'member@example.test',
		organization_id: 'org-a',
		organization_name: 'Alpha Company',
		category: 'bug',
		message: 'Calendar selection disappeared',
		page_url: '/org/alpha/calendar?day=2026-09-30',
		status: 'new',
		admin_notes: null,
		created_at: '2026-09-30T01:00:00.000Z',
		updated_at: '2026-09-30T02:00:00.000Z',
		github_issue_number: 42,
		github_issue_url: 'https://github.com/example/repository/issues/42',
		page_section: 'Calendar',
		...overrides
	};
}

function provider(rows: FeedbackExportRow[] = []) {
	const state = {
		rows,
		inserted: [] as Record<string, unknown>[],
		error: null as { message: string } | null,
		failedPage: null as number | null
	};

	function query() {
		const filters: Array<(row: FeedbackExportRow) => boolean> = [];
		let columns = '*';
		const ordering: Array<{ column: keyof FeedbackExportRow; ascending: boolean }> = [];
		function matching() {
			const selected = state.rows.filter((row) => filters.every((filter) => filter(row)));
			return selected.toSorted((left, right) => {
				for (const { column, ascending } of ordering) {
					const compared = String(left[column]).localeCompare(String(right[column]));
					if (compared) return ascending ? compared : -compared;
				}
				return 0;
			});
		}
		function project(row: FeedbackExportRow) {
			return columns === '*'
				? { ...row }
				: Object.fromEntries(
						columns.split(',').map((column) => [column.trim(), row[column.trim() as keyof FeedbackExportRow]])
					);
		}
		const builder = {
			select(selected = '*') {
				columns = selected;
				return builder;
			},
			eq(column: keyof FeedbackExportRow, value: string) {
				filters.push((row) => row[column] === value);
				return builder;
			},
			order(column: keyof FeedbackExportRow, options: { ascending: boolean }) {
				ordering.push({ column, ascending: options.ascending });
				return builder;
			},
			async insert(value: Record<string, unknown>) {
				if (!state.error) state.inserted.push({ ...value });
				return { error: state.error };
			},
			async range(from: number, to: number) {
				return {
					data: matching()
						.slice(from, Math.min(to + 1, from + 1000))
						.map(project),
					error: state.failedPage === from ? { message: 'page unavailable' } : state.error
				};
			}
		};
		return builder;
	}

	const client = {
		from(table: string) {
			if (table !== 'beta_feedback') throw new Error(`Unexpected table ${table}`);
			return query();
		}
	} as unknown as SupabaseClient;
	return { client, state };
}

describe('Feedback provider', () => {
	it('keeps privileged client access lazy and inserts the exact account and message payload', async () => {
		const { client, state } = provider();
		const getClient = vi.fn(() => client);
		const submission = createFeedbackSubmission({ store: createSupabaseFeedbackSubmissionStore(getClient) });

		await expect(submission.submit({ userId: 'member-a', message: '   ' })).resolves.toMatchObject({
			status: 'validation_error'
		});
		expect(getClient).not.toHaveBeenCalled();

		await createSupabaseFeedbackSubmissionStore(getClient).insertFeedbackSubmission({
			userId: 'member-a',
			userEmail: 'member@example.test',
			organizationId: 'org-a',
			organizationName: 'Alpha Company',
			category: 'bug',
			message: 'Calendar selection disappeared',
			pageUrl: '/org/alpha/calendar',
			pageSection: 'Calendar',
			errorReference: 'a0000000-0000-4000-8000-000000190001'
		});

		expect(state.inserted).toEqual([
			{
				user_id: 'member-a',
				user_email: 'member@example.test',
				organization_id: 'org-a',
				organization_name: 'Alpha Company',
				category: 'bug',
				message: 'Calendar selection disappeared',
				page_url: '/org/alpha/calendar',
				page_section: 'Calendar',
				error_reference: 'a0000000-0000-4000-8000-000000190001'
			}
		]);
	});

	it('exports every saved field and every request-visible page only for the requested Organization', async () => {
		const witness = savedFeedback({ id: 'last-page' });
		const { client } = provider([
			...Array.from({ length: 1000 }, (_, index) => savedFeedback({ id: `earlier-${index}` })),
			witness,
			savedFeedback({ id: 'foreign', organization_id: 'org-b' }),
			savedFeedback({ id: 'unattached', organization_id: null })
		]);

		const rows = await listFeedbackExportRows(client, 'org-a');

		expect(rows).toHaveLength(1001);
		expect(rows.find((row) => row.id === 'last-page')).toEqual({
			id: 'last-page',
			user_id: 'member-a',
			user_email: 'member@example.test',
			organization_id: 'org-a',
			organization_name: 'Alpha Company',
			category: 'bug',
			message: 'Calendar selection disappeared',
			page_url: '/org/alpha/calendar?day=2026-09-30',
			status: 'new',
			admin_notes: null,
			created_at: '2026-09-30T01:00:00.000Z',
			updated_at: '2026-09-30T02:00:00.000Z',
			github_issue_number: 42,
			github_issue_url: 'https://github.com/example/repository/issues/42',
			page_section: 'Calendar'
		});
	});

	it('rejects a later-page export failure rather than publishing a partial export', async () => {
		const { client, state } = provider(
			Array.from({ length: 1001 }, (_, index) => savedFeedback({ id: `item-${index}` }))
		);
		state.failedPage = 1000;

		await expect(listFeedbackExportRows(client, 'org-a')).rejects.toThrow('Failed to export feedback');
	});

	it('surfaces provider failures without accepting accompanying rows/counts or mutating records', async () => {
		const { client, state } = provider([savedFeedback()]);
		state.error = { message: 'provider unavailable' };

		await expect(listFeedbackExportRows(client, 'org-a')).rejects.toThrow('Failed to export feedback');
		await expect(
			createSupabaseFeedbackSubmissionStore(() => client).insertFeedbackSubmission({
				userId: 'member-a',
				userEmail: 'member@example.test',
				organizationId: null,
				organizationName: null,
				category: 'general',
				message: 'Keep the failed attempt visible',
				pageUrl: null,
				pageSection: null,
				errorReference: null
			})
		).rejects.toThrow('Failed to insert feedback');
		expect(state.rows[0].status).toBe('new');
		expect(state.inserted).toEqual([]);
	});
});
