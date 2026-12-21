import { afterEach, describe, expect, it, vi } from 'vitest';
import { bulkArchivePersonnel } from './bulkArchivePersonnel';

describe('bulkArchivePersonnel', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('sends one request for all selected personnel ids', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				archivedIds: ['p-1', 'p-2'],
				approvalRequestedIds: [],
				errors: []
			})
		});
		vi.stubGlobal('fetch', fetchMock);

		const result = await bulkArchivePersonnel('org-1', ['p-1', 'p-2']);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/personnel/archive-batch', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ids: ['p-1', 'p-2'] })
		});
		expect(result.archivedIds).toEqual(['p-1', 'p-2']);
	});
	it.each([
		['a null result', null],
		['an unconfirmed target', { archivedIds: ['p-1'], approvalRequestedIds: [], errors: [] }],
		['an unselected target', { archivedIds: ['foreign', 'p-2'], approvalRequestedIds: [], errors: [] }],
		['contradictory acknowledgements', { archivedIds: ['p-1'], approvalRequestedIds: ['p-1'], errors: [] }]
	])('rejects %s before callers can apply local acknowledgements', async (_reason, result) => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => result });
		vi.stubGlobal('fetch', fetchMock);
		await expect(bulkArchivePersonnel('org-1', ['p-1', 'p-2'])).rejects.toThrow();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	describe('with more personnel than one request takes', () => {
		const people = Array.from({ length: 504 }, (_, index) => `p-${index}`);
		const archiving = (init: RequestInit) => {
			const { ids } = JSON.parse(String(init.body)) as { ids: string[] };
			return {
				ok: true,
				json: async () => ({ archivedIds: ids, approvalRequestedIds: [], errors: [], undo: `token-${ids[0]}` })
			};
		};

		it('archives 504 in requests of at most 100 and keeps one Undo token for each', async () => {
			const fetchMock = vi.fn(async (_url: string, init: RequestInit) => archiving(init));
			vi.stubGlobal('fetch', fetchMock);

			const result = await bulkArchivePersonnel('org-1', people);

			expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)).ids.length)).toEqual([
				100, 100, 100, 100, 100, 4
			]);
			expect(result.archivedIds).toEqual(people);
			expect(result.undo).toHaveLength(6);
			expect(result.errors).toEqual([]);
		});

		it('reports the people left as errors when a later request fails, and keeps the archives that saved', async () => {
			let calls = 0;
			vi.stubGlobal(
				'fetch',
				vi.fn(async (_url: string, init: RequestInit) => {
					calls++;
					return calls <= 2 ? archiving(init) : { ok: false, json: async () => ({}) };
				})
			);

			const result = await bulkArchivePersonnel('org-1', people);

			expect(result.archivedIds).toEqual(people.slice(0, 200));
			expect(result.errors.map((error) => error.id)).toEqual(people.slice(200));
			expect(result.undo).toHaveLength(2);
		});

		it('still rejects when the first request fails, because nothing was archived', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => ({ ok: false, json: async () => ({}) }))
			);
			await expect(bulkArchivePersonnel('org-1', people)).rejects.toThrow('Archive result could not be confirmed');
		});
	});
});
