// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogFilters } from '$lib/audit/auditLogFilters';
import type { AuditLogEntry, AuditLogQueryResult } from '$lib/audit/contracts';
import type { LogsFilterOptions } from '../settingsSectionTypes';

const { goto, invalidateAll } = vi.hoisted(() => ({
	goto: vi.fn(async () => {}),
	invalidateAll: vi.fn(async () => {})
}));
vi.mock('$app/navigation', () => ({ goto, invalidateAll }));
vi.mock('$app/state', () => ({ page: { params: { orgId: 'test-org' } } }));

import Page from './+page.svelte';

const PERSON = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const CURSOR = '2026-10-15T12:00:00.000000+00:00_33333333-3333-4333-8333-333333333333';

const OPTIONS: LogsFilterOptions = {
	people: [
		{ id: PERSON, label: 'SGT Rivera, Sam', archived: false },
		{ id: '44444444-4444-4444-8444-444444444444', label: 'SPC Able, Jane', archived: true }
	],
	members: [{ userId: MEMBER, label: 'SSG Doe, Pat' }],
	actions: ['org.renamed', 'availability.deleted']
};

afterEach(() => {
	cleanup();
	goto.mockClear();
	invalidateAll.mockClear();
	vi.unstubAllGlobals();
});

type Row = Pick<AuditLogEntry, 'action' | 'createdAt'> & Partial<AuditLogEntry>;

function entriesOf(rows: Row[], idPrefix = 'audit'): AuditLogEntry[] {
	return rows.map((row, index) => ({
		id: `${idPrefix}-${index}`,
		userId: 'user-1',
		actor: 'dana@army.mil',
		resourceType: null,
		resourceId: null,
		details: null,
		recordLabel: null,
		subject: null,
		batchId: null,
		...row
	}));
}

interface Setup {
	rows?: Row[];
	nextCursor?: string | null;
	filters?: AuditLogFilters;
	auditLog?: Promise<AuditLogQueryResult>;
	options?: Promise<LogsFilterOptions>;
}

function pageData({ rows = [], nextCursor = null, filters = {}, auditLog, options }: Setup) {
	return {
		logsSettings: {
			timeZone: 'America/New_York',
			today: '2026-10-19',
			filters,
			auditLog: auditLog ?? Promise.resolve({ logs: entriesOf(rows), nextCursor })
		},
		filterOptions: options ?? Promise.resolve(OPTIONS)
	} as never;
}

async function renderLogs(setup: Setup = {}) {
	const view = render(Page, { props: { data: pageData(setup), form: null, params: { orgId: 'test-org' } } });
	const table = within(await screen.findByRole('table', { name: 'Organization audit log entries' }));
	return { ...view, table };
}

type Day = { title: string; count: string; entries: string[] };

function days(table: ReturnType<typeof within>): Day[] {
	const result: Day[] = [];
	for (const row of table.getAllByRole('row').slice(1)) {
		const head = row.querySelector('th[scope="colgroup"]');
		if (head) {
			const [title, detail] = Array.from(head.children, (part: Element) => part.textContent?.trim() ?? '');
			result.push({ title, count: /(\d+\+?) entr/.exec(detail)?.[1] ?? '', entries: [] });
		} else {
			result.at(-1)?.entries.push(row.querySelector('time')?.getAttribute('datetime') ?? '');
		}
	}
	return result;
}

const MIXED: Row[] = [
	{
		action: 'organization.settings_updated',
		createdAt: '2026-10-20T03:30:00Z',
		details: { previous_disabled_features: [], disabled_features: ['training'] }
	},
	{
		action: 'deletion_request.approved',
		createdAt: '2026-10-19T17:05:00Z',
		details: { subject_type: 'training_record', subject_label: 'Weapons Qualification' }
	},
	{ action: 'member.invite', createdAt: '2026-10-18T22:00:00Z', details: { email: 'b***@army.mil' } },
	{
		action: 'personnel.updated',
		createdAt: '2026-10-15T12:00:00Z',
		details: { subject_label: 'SPC Reed' },
		userId: null,
		actor: null
	}
];

describe('logs settings page', () => {
	describe('loading more', () => {
		function stubFetch(...responses: (AuditLogQueryResult | Error)[]) {
			const fetchMock = vi.fn(async (_url: string) => {
				const next = responses.shift();
				if (!next || next instanceof Error) return new Response('{}', { status: 500 });
				return Response.json(next);
			});
			vi.stubGlobal('fetch', fetchMock);
			return fetchMock;
		}

		it('reads the next page with the filters and cursor, appends it, and ends when no cursor comes back', async () => {
			const fetchMock = stubFetch({
				logs: entriesOf([{ action: 'personnel.updated', createdAt: '2026-10-10T12:00:00Z' }], 'next'),
				nextCursor: null
			});
			const { table } = await renderLogs({ rows: MIXED, nextCursor: CURSOR, filters: { userId: MEMBER } });

			expect(days(table).at(-1)).toMatchObject({ title: '15 Oct', count: '1+' });

			await fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

			await waitFor(() => expect(days(table)).toHaveLength(4));
			const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'https://app.test');
			expect(url.pathname).toBe('/org/test-org/api/audit-log');
			expect(url.searchParams.get('member')).toBe(MEMBER);
			expect(url.searchParams.get('after')).toBe(CURSOR);
			expect(days(table).map((day) => [day.title, day.count])).toEqual([
				['Today', '2'],
				['Yesterday', '1'],
				['15 Oct', '1'],
				['10 Oct', '1']
			]);
			expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
		});
	});
});
