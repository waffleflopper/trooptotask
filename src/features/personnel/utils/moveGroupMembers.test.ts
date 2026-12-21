import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveGroupMembers, undoGroupMoves } from './moveGroupMembers';
import { PEOPLE_PER_REQUEST } from './requestInBatches';

describe('moveGroupMembers', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('sends one batch write and returns who moved, who could not and where each moved Person was', async () => {
		const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
			Response.json({ groupId: 'g-2', movedIds: ['a'], unavailableIds: ['b'], previousGroupIds: { a: null } })
		);
		vi.stubGlobal('fetch', fetchMock);

		await expect(moveGroupMembers('org-1', ['a', 'b'], 'g-2')).resolves.toEqual({
			groupId: 'g-2',
			movedIds: ['a'],
			unavailableIds: ['b'],
			previousGroupIds: new Map([['a', null]])
		});
		expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
			[
				'/org/org-1/api/personnel/group-membership',
				'POST',
				JSON.stringify({ personnelIds: ['a', 'b'], groupId: 'g-2' })
			]
		]);
	});

	it('rejects with the reason a refused write gives, and as unconfirmed for a lost or unreadable reply', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ message: 'Not allowed' }, { status: 403 }))
		);
		await expect(moveGroupMembers('org-1', ['a'], null)).rejects.toThrow('Not allowed');

		for (const reply of [
			() => Promise.reject(new TypeError('fetch failed')),
			async () => Response.json({ movedIds: ['someone-else'], unavailableIds: [], previousGroupIds: {} }),
			async () => Response.json({ movedIds: ['a'], unavailableIds: [] }),
			async () => Response.json({ movedIds: [], unavailableIds: ['a'], previousGroupIds: { a: 'g-1' } })
		]) {
			vi.stubGlobal('fetch', vi.fn(reply));
			await expect(moveGroupMembers('org-1', ['a'], null)).rejects.toThrow(
				"We couldn't confirm the Group change. Reload to see what saved."
			);
		}
	});
});

describe('moveGroupMembers with more People than one request takes', () => {
	afterEach(() => vi.unstubAllGlobals());
	const people = Array.from({ length: 504 }, (_, index) => `p-${index}`);
	const echoing = (init?: RequestInit) => {
		const { personnelIds } = JSON.parse(init?.body as string) as { personnelIds: string[] };
		return Response.json({
			movedIds: personnelIds,
			unavailableIds: [],
			previousGroupIds: Object.fromEntries(personnelIds.map((id) => [id, null]))
		});
	};

	it('moves 504 People in requests of at most 100 and answers for all of them', async () => {
		const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => echoing(init));
		vi.stubGlobal('fetch', fetchMock);

		const result = await moveGroupMembers('org-1', people, 'g-2');

		const sizes = fetchMock.mock.calls.map(([, init]) => JSON.parse(init?.body as string).personnelIds.length);
		expect(sizes).toEqual([100, 100, 100, 100, 100, 4]);
		expect(result.movedIds).toEqual(people);
		expect(result.previousGroupIds.size).toBe(504);
		expect(result.interrupted).toBeUndefined();
	});

	it('says who was left when a later request fails, instead of failing the whole move', async () => {
		let calls = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init?: RequestInit) => {
				calls++;
				return calls === 1 ? echoing(init) : Response.json({ message: 'Not allowed' }, { status: 403 });
			})
		);

		const result = await moveGroupMembers('org-1', people, 'g-2');

		expect(result.movedIds).toHaveLength(PEOPLE_PER_REQUEST);
		expect(result.interrupted).toEqual({ message: 'Not allowed', notDoneIds: people.slice(PEOPLE_PER_REQUEST) });
	});

	it('still rejects when the first request fails, because nothing was moved', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ message: 'Not allowed' }, { status: 403 }))
		);
		await expect(moveGroupMembers('org-1', people, 'g-2')).rejects.toThrow('Not allowed');
	});

	it('puts 504 People back in requests of at most 100', async () => {
		const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
			const { moves } = JSON.parse(init?.body as string) as { moves: { personnelId: string }[] };
			return Response.json({ restoredIds: moves.map((move) => move.personnelId), changedIds: [] });
		});
		vi.stubGlobal('fetch', fetchMock);

		const result = await undoGroupMoves(
			'org-1',
			people.map((personnelId) => ({ personnelId, fromGroupId: 'g-2', toGroupId: null }))
		);

		expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init?.body as string).moves.length)).toEqual([
			100, 100, 100, 100, 100, 4
		]);
		expect(result.restoredIds).toHaveLength(504);
	});
});

describe('undoGroupMoves', () => {
	afterEach(() => vi.unstubAllGlobals());
	const moves = [
		{ personnelId: 'a', fromGroupId: 'g-2', toGroupId: 'g-1' },
		{ personnelId: 'b', fromGroupId: 'g-2', toGroupId: null }
	];

	it('sends the pairs in one request and returns who was put back and who changed since', async () => {
		const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
			Response.json({ restoredIds: ['a'], changedIds: ['b'] })
		);
		vi.stubGlobal('fetch', fetchMock);

		await expect(undoGroupMoves('org-1', moves)).resolves.toEqual({ restoredIds: ['a'], changedIds: ['b'] });
		expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
			['/org/org-1/api/personnel/group-membership/undo', 'POST', JSON.stringify({ moves })]
		]);
	});

	it('rejects with the reason a refused request gives, and as unconfirmed for a lost or foreign reply', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ message: 'Not allowed' }, { status: 403 }))
		);
		await expect(undoGroupMoves('org-1', moves)).rejects.toThrow('Not allowed');

		for (const reply of [
			() => Promise.reject(new TypeError('fetch failed')),
			async () => Response.json({ restoredIds: ['someone-else'], changedIds: [] })
		]) {
			vi.stubGlobal('fetch', vi.fn(reply));
			await expect(undoGroupMoves('org-1', moves)).rejects.toThrow(
				"We couldn't confirm the Group change. Reload to see what saved."
			);
		}
	});
});
