// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RatingSchemeEntryEditorData } from '$features/rating-scheme';
import type { DashboardScreenModel } from '../../read-model/dashboardScreenModel.svelte';
import EntryModalTestDouble from './EntryModal.test-support.svelte';
import UpdateStatusPanel from './UpdateStatusPanel.svelte';

const entry = {
	id: 'e1',
	ratedPersonId: 'p-patel',
	evalType: 'NCOER',
	ratingPeriodEnd: '2026-09-30',
	workflowStatus: null
} as RatingSchemeEntryEditorData['entry'];

const respond = (body: unknown, status = 200) =>
	fetchMock.mockReturnValueOnce(Promise.resolve(new Response(JSON.stringify(body), { status })));

const fetchMock = vi.fn();

function open({
	personnelLookup = [] as RatingSchemeEntryEditorData['personnelLookup'],
	loadedEntries = [] as Record<string, unknown>[]
} = {}) {
	const updates = {
		refreshSummary: vi.fn(),
		refreshTaskings: vi.fn(),
		retryTaskings: vi.fn(),
		retryAdminAttention: vi.fn(),
		putRecord: vi.fn()
	};
	const close = vi.fn();
	const save = vi.fn((command: () => Promise<void>) => command());
	render(UpdateStatusPanel, {
		props: {
			model: {
				inputs: { page: { orgId: 'org-1', dashboard: { data: { ratingSchemeEntries: loadedEntries } } } }
			} as unknown as DashboardScreenModel,
			access: { can: () => true, isPrivileged: false },
			updates,
			save,
			saving: false,
			failure: null,
			close,
			orgId: 'org-1',
			editor: { entry, personnelLookup },
			Modal: EntryModalTestDouble as never
		}
	});
	return { updates, close, save };
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('UpdateStatusPanel', () => {
	it('marks the evaluation completed and shows it on the page', async () => {
		const { updates } = open();
		respond({ entry: { ...entry, workflowStatus: 'completed', notes: 'kept out' }, moved: true });

		await fireEvent.click(screen.getByRole('button', { name: 'Mark completed' }));

		expect(await screen.findByText('Modal says: done completed')).toBeTruthy();
		const [url, request] = fetchMock.mock.calls[0];
		expect([url, request.method, JSON.parse(request.body)]).toEqual([
			'/org/org-1/api/rating-scheme/e1/workflow',
			'POST',
			{ from: null, to: 'completed' }
		]);
		expect(updates.putRecord.mock.calls).toEqual([
			[
				'org-1',
				{
					list: 'ratingSchemeEntries',
					record: {
						id: 'e1',
						ratedPersonId: 'p-patel',
						evalType: 'NCOER',
						ratingPeriodEnd: '2026-09-30',
						workflowStatus: 'completed'
					}
				}
			]
		]);
	});

	it('keeps the rated person named when a save leaves the entry overdue', async () => {
		const { updates } = open({
			loadedEntries: [{ ...entry, ratedPersonName: 'SPC Patel, Ravi' }]
		});
		respond({ ...entry, notes: 'Updated' });

		await fireEvent.click(screen.getByRole('button', { name: 'Save notes' }));

		await waitFor(() => expect(updates.putRecord).toHaveBeenCalledTimes(1));
		const [url, request] = fetchMock.mock.calls[0];
		expect([url, request.method, JSON.parse(request.body)]).toEqual([
			'/org/org-1/api/rating-scheme',
			'PUT',
			{ id: 'e1', notes: 'Updated' }
		]);
		expect(updates.putRecord.mock.calls[0][1].record).toEqual({
			id: 'e1',
			ratedPersonId: 'p-patel',
			evalType: 'NCOER',
			ratingPeriodEnd: '2026-09-30',
			workflowStatus: null,
			ratedPersonName: 'SPC Patel, Ravi'
		});
	});

	it('shows the closed evaluation and its successor after a change of rater', async () => {
		const { updates } = open();
		respond({
			entry: { ...entry, ratingPeriodEnd: '2026-06-30', reportType: 'CR', workflowStatus: 'completed' },
			successor: { ...entry, id: 'e2', ratingPeriodEnd: '2027-06-30', reportType: 'AN', raterName: 'SSG New' }
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Change rater' }));

		expect(await screen.findByText('Modal says: done true')).toBeTruthy();
		const [url, request] = fetchMock.mock.calls[0];
		expect([url, request.method, JSON.parse(request.body)]).toEqual([
			'/org/org-1/api/rating-scheme/e1/change-rater',
			'POST',
			{ changeDate: '2026-06-30', raterPersonId: null, raterName: 'SSG New' }
		]);
		expect(updates.putRecord.mock.calls.map(([, change]) => change.record)).toEqual([
			{
				id: 'e1',
				ratedPersonId: 'p-patel',
				evalType: 'NCOER',
				ratingPeriodEnd: '2026-06-30',
				workflowStatus: 'completed'
			},
			{ id: 'e2', ratedPersonId: 'p-patel', evalType: 'NCOER', ratingPeriodEnd: '2027-06-30', workflowStatus: null }
		]);
	});
});
