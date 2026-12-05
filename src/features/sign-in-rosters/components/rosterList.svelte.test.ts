import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignInRoster } from '../sign-in-rosters.types';
import { RosterList } from './rosterList.svelte';

const SCAN = 'org-1/sign-in-rosters/signed/scan.pdf';

function roster(id: string, signedFilePath: string | null): SignInRoster {
	return {
		id,
		title: id,
		rosterDate: null,
		blankDate: true,
		separateByGroup: false,
		sortBy: 'alphabetical',
		personnelSnapshot: [],
		filterConfig: null,
		signedFilePath,
		createdBy: 'user-1',
		createdAt: '2026-03-28T12:00:00.000Z'
	};
}

function reply(body: unknown, status = 200) {
	return { ok: status < 300, status, json: async () => body } as Response;
}

describe('RosterList failures', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	function serve(onDelete: () => Promise<Response>, listed: () => SignInRoster[]) {
		const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
			init?.method === 'DELETE' ? onDelete() : reply({ rosters: listed(), total: listed().length, unsigned: 0 })
		);
		vi.stubGlobal('fetch', fetchMock);
		return fetchMock;
	}

	it('keeps a scan that changed since the list loaded and reloads to show the newer one', async () => {
		const newer = 'org-1/sign-in-rosters/signed/newer.pdf';
		let current = SCAN;
		const fetchMock = serve(
			async () => {
				current = newer;
				return reply({ message: 'This signed scan changed. Reload to review it.' }, 409);
			},
			() => [roster('signed', current)]
		);
		const list = new RosterList('org-1');
		await list.load(true);

		await list.removeScan(list.rosters[0]);

		expect(list.scanErrors.get('signed')).toBe('This signed scan changed. Reload to review it.');
		await vi.waitFor(() => expect(list.rosters[0]?.signedFilePath).toBe(newer));
		expect(fetchMock.mock.calls.filter(([, init]) => init?.method !== 'DELETE')).toHaveLength(2);
	});

	it.each([['a refused remove', () => Promise.resolve(reply({ message: 'Not allowed' }, 403)), 'Not allowed']])(
		'keeps the scan and shows an error for %s',
		async (_case, onDelete, shown) => {
			serve(onDelete, () => [roster('signed', SCAN)]);
			const list = new RosterList('org-1');
			await list.load(true);

			await list.removeScan(list.rosters[0]);

			expect(list.rosters[0].signedFilePath).toBe(SCAN);
			expect(list.scanErrors.get('signed')).toEqual(shown);
		}
	);

	it.each([['a refused deletion', () => Promise.resolve(reply({ message: 'Not allowed' }, 403)), 'Not allowed']])(
		'keeps the roster and the confirmation open after %s',
		async (_case, onDelete, shown) => {
			serve(onDelete, () => [roster('bare', null)]);
			const list = new RosterList('org-1');
			await list.load(true);

			expect(await list.deleteRoster(list.rosters[0])).toBe(false);

			expect(list.rosters.map((kept) => kept.id)).toEqual(['bare']);
			expect(list.total).toBe(1);
			expect(list.deleteError).toEqual(shown);
		}
	);
});
