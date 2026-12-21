import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endOrganizationLifetime } from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';
import { archiveUndoAction, undoArchive, type ArchiveUndone } from './archiveUndo';

const { invalidateMock } = vi.hoisted(() => ({ invalidateMock: vi.fn() }));
vi.mock('$app/navigation', () => ({ invalidate: invalidateMock }));

const nothing: ArchiveUndone = { restoredIds: [], changedIds: [], withdrawnRequestIds: [], reviewedRequestIds: [] };
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const spies = () => ({
	success: vi.spyOn(toastStore, 'success'),
	warning: vi.spyOn(toastStore, 'warning'),
	error: vi.spyOn(toastStore, 'error')
});

beforeEach(() => {
	fetchMock.mockReset();
	invalidateMock.mockReset().mockResolvedValue(undefined);
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('undoArchive', () => {
	it('sends the token and returns what was restored, withdrawn and left alone', async () => {
		const reply = { ...nothing, restoredIds: ['a'], changedIds: ['b'], withdrawnRequestIds: ['r'] };
		fetchMock.mockResolvedValueOnce(Response.json(reply));

		await expect(undoArchive('org-1', 'token-1')).resolves.toEqual(reply);
		expect(fetchMock.mock.calls.map(([url, init]) => [url, init.method, init.body])).toEqual([
			['/org/org-1/api/personnel/archive-batch/undo', 'POST', JSON.stringify({ token: 'token-1' })]
		]);
	});

	it('rejects with the reason a refused request gives, and as unconfirmed for a lost or malformed reply', async () => {
		fetchMock.mockResolvedValueOnce(Response.json({ message: 'This Undo has expired.' }, { status: 410 }));
		await expect(undoArchive('org-1', 't')).rejects.toThrow('This Undo has expired.');

		fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
		await expect(undoArchive('org-1', 't')).rejects.toThrow('Undo could not be confirmed');

		fetchMock.mockResolvedValueOnce(Response.json({ restoredIds: ['a'] }));
		await expect(undoArchive('org-1', 't')).rejects.toThrow('Undo could not be confirmed');
	});
});

describe('archiveUndoAction', () => {
	it('writes and says nothing when the Organization ends while the request runs', async () => {
		let resolveFetch!: (response: Response) => void;
		fetchMock.mockImplementationOnce(() => new Promise((resolve) => (resolveFetch = resolve)));
		const { success } = spies();

		archiveUndoAction('org-1', 'token-1', () => true).onClick();
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
		endOrganizationLifetime();
		resolveFetch(Response.json({ ...nothing, restoredIds: ['a'] }));
		await flush();

		expect(success).not.toHaveBeenCalled();
		expect(invalidateMock).not.toHaveBeenCalled();
	});
});
