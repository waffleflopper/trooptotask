import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PinnedGroupsStore } from './pinnedGroups.svelte';
import { confirmedSequence } from '$lib/stores/core';

describe('pinned Group state', () => {
	let store: PinnedGroupsStore;

	beforeEach(() => {
		vi.restoreAllMocks();
		store = new PinnedGroupsStore();
		store.load([], 'org-1');
	});

	it.each([
		{ action: 'pin', initial: ['Alpha'], group: 'Bravo' },
		{ action: 'unpin', initial: ['Alpha', 'Bravo'], group: 'Bravo' }
	] as const)('does not roll back a new Organization after failed $action', async ({ action, initial, group }) => {
		store.load([...initial], 'org-1');
		let rejectRequest!: (error: Error) => void;
		vi.stubGlobal(
			'fetch',
			vi.fn(
				() =>
					new Promise((_resolve, reject) => {
						rejectRequest = reject;
					})
			)
		);

		const mutation = store[action](group);
		store.load(['Bravo', 'Charlie'], 'org-2');
		rejectRequest(new Error('Old Organization request failed'));

		expect(await mutation).toBe(false);
		expect(store.orgId).toBe('org-2');
		expect(store.list).toEqual(['Bravo', 'Charlie']);
	});

	it.each([
		{ action: 'pin', group: 'Charlie', optimistic: ['Alpha', 'Bravo', 'Charlie'] },
		{ action: 'unpin', group: 'Bravo', optimistic: ['Alpha'] }
	] as const)(
		'updates $action immediately and restores current order on failure',
		async ({ action, group, optimistic }) => {
			store.load(['Alpha', 'Bravo'], 'org-1');
			let rejectRequest!: (error: Error) => void;
			vi.stubGlobal(
				'fetch',
				vi.fn(
					(_url: string, init?: RequestInit) =>
						new Promise((resolve, reject) => {
							if (init?.method) rejectRequest = reject;
							else resolve({ ok: true, status: 200, json: () => Promise.resolve(['Alpha', 'Bravo']) });
						})
				)
			);

			const mutation = store[action](group);
			expect(store.list).toEqual(optimistic);
			rejectRequest(new Error('Current request failed'));
			expect(await mutation).toBe(false);
			expect(store.list).toEqual(['Alpha', 'Bravo']);
		}
	);

	it('keeps a pin and an unpin saved after an older snapshot was requested', async () => {
		store.load(['Alpha', 'Bravo'], 'org-1');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }));
		const requested = confirmedSequence();
		await store.pin('Charlie');
		await store.unpin('Alpha');

		store.load(['Alpha', 'Bravo'], 'org-1', requested);
		expect(store.list).toEqual(['Bravo', 'Charlie']);

		store.load(['Bravo'], 'org-1', confirmedSequence());
		expect(store.list).toEqual(['Bravo']);
	});

	it('does not bring back the pin of a Group deleted after an older snapshot was requested', () => {
		store.load(['Alpha', 'Bravo'], 'org-1');
		const requested = confirmedSequence();
		store.forgetGroup('Bravo');

		store.load(['Alpha', 'Bravo'], 'org-1', requested);
		expect(store.list).toEqual(['Alpha']);
	});

	it('does not bring back a pin saved in another Organization', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }));
		const requested = confirmedSequence();
		await store.pin('Charlie');

		store.load([], 'org-2', requested);
		expect(store.list).toEqual([]);
	});
});
