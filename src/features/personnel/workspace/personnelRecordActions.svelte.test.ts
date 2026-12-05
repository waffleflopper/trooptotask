import { afterEach, describe, expect, it, vi } from 'vitest';
import { toastStore } from '$lib/stores/toast.svelte';
import type { Personnel } from '../personnel.types';
import { personnelStore } from '../stores/personnel.svelte';
import { PersonnelRecordActions, type PersonnelRecordActionsDeps } from './personnelRecordActions.svelte';

const person: Personnel = {
	id: 'person-1',
	slug: 'rivera-monica',
	rank: 'SGT',
	lastName: 'Rivera',
	firstName: 'Monica',
	mos: '68W',
	clinicRole: 'Medic',
	ets: '2026-06-20',
	deros: null,
	groupId: 'group-1',
	groupName: 'Alpha',
	archivedAt: null
};

const { appPage } = vi.hoisted(() => ({
	appPage: { url: new URL('http://localhost/org/org-alpha/personnel/rivera-monica') }
}));
vi.mock('$app/state', () => ({ page: appPage }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn().mockResolvedValue(undefined) }));

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	appPage.url = new URL('http://localhost/org/org-alpha/personnel/rivera-monica');
});

function makeActions(deps: PersonnelRecordActionsDeps = {}) {
	return new PersonnelRecordActions(() => ({ orgId: 'org-1', orgUrlSegment: 'org-alpha', person }), deps);
}

describe('PersonnelRecordActions', () => {
	it('downloads the export under the server filename', async () => {
		const blob = new Blob(['records']);
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			headers: new Headers({ 'Content-Disposition': 'attachment; filename="rivera-records.xlsx"' }),
			blob: () => Promise.resolve(blob)
		});
		const downloadBlob = vi.fn();
		const actions = makeActions({ fetch: fetchMock as typeof fetch, downloadBlob });

		await actions.exportRecords();

		expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/personnel/person-1/export');
		expect(downloadBlob).toHaveBeenCalledWith(blob, 'rivera-records.xlsx');
		expect(actions.exportError).toBe('');
	});

	it('sends an archive that needs approval through the archive batch and stays on the record', async () => {
		personnelStore.load([], 'another-org');
		const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
			url.endsWith('/archive-batch')
				? Response.json({ archivedIds: [], approvalRequestedIds: ['person-1'], errors: [], undo: 'token-1' })
				: Response.json({ requiresApproval: true }, { status: 202 })
		);
		vi.stubGlobal('fetch', fetchMock);
		const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		const goto = vi.fn();
		const actions = makeActions({ goto });
		actions.confirmingArchive = true;

		await actions.confirmArchive();

		expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
			['/org/org-1/api/personnel', 'DELETE', JSON.stringify({ id: 'person-1' })],
			['/org/org-1/api/personnel/archive-batch', 'POST', JSON.stringify({ ids: ['person-1'] })]
		]);
		expect(success).toHaveBeenCalledOnce();
		expect(personnelStore.items).toEqual([]);
		expect(actions.confirmingArchive).toBe(false);
		expect(actions.archiving).toBe(false);
		expect(goto).not.toHaveBeenCalled();
	});
});
