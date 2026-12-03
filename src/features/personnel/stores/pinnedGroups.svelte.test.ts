import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PinnedGroupsStore } from './pinnedGroups.svelte';
import {
	CONFIRMED_CHANGE_RETENTION_MS,
	confirmedSequence,
	endOrganizationLifetime,
	SnapshotTooOldError
} from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';

describe('pinned Group state', () => {
	let store: PinnedGroupsStore;

	beforeEach(() => {
		vi.restoreAllMocks();
		store = new PinnedGroupsStore();
		store.load([], 'org-1');
	});

	it('should not clobber optimistic pin when load is called mid-flight', async () => {
		store.load(['Alpha'], 'org-1');

		let resolveFetch!: (value: unknown) => void;
		const fetchPromise = new Promise((resolve) => {
			resolveFetch = resolve;
		});
		vi.stubGlobal(
			'fetch',
			vi.fn().mockReturnValue(fetchPromise.then(() => ({ ok: true, status: 200, json: () => Promise.resolve({}) })))
		);

		const pinPromise = store.pin('Bravo');

		expect(store.list).toEqual(['Alpha', 'Bravo']);

		store.load(['Alpha'], 'org-1');

		expect(store.list).toContain('Bravo');

		resolveFetch(undefined);
		await pinPromise;
	});

	it('should not clobber optimistic unpin when load is called mid-flight', async () => {
		store.load(['Alpha', 'Bravo'], 'org-1');

		let resolveFetch!: (value: unknown) => void;
		const fetchPromise = new Promise((resolve) => {
			resolveFetch = resolve;
		});
		vi.stubGlobal(
			'fetch',
			vi.fn().mockReturnValue(fetchPromise.then(() => ({ ok: true, status: 200, json: () => Promise.resolve({}) })))
		);

		const unpinPromise = store.unpin('Bravo');

		expect(store.list).toEqual(['Alpha']);

		store.load(['Alpha', 'Bravo'], 'org-1');

		expect(store.list).not.toContain('Bravo');

		resolveFetch(undefined);
		await unpinPromise;
	});

	it('should allow load when org changes during in-flight mutation', async () => {
		store.load(['Alpha'], 'org-1');

		let resolveFetch!: (value: unknown) => void;
		vi.stubGlobal(
			'fetch',
			vi.fn().mockReturnValue(
				new Promise((resolve) => {
					resolveFetch = resolve;
				}).then(() => ({ ok: true, status: 200, json: () => Promise.resolve({}) }))
			)
		);

		const pinPromise = store.pin('Bravo');

		store.load(['Charlie'], 'org-2');
		expect(store.list).toEqual(['Charlie']);

		resolveFetch(undefined);
		await pinPromise;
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
		{ action: 'pin', initial: ['Alpha'], group: 'Bravo' },
		{ action: 'unpin', initial: ['Alpha', 'Bravo'], group: 'Bravo' }
	] as const)(
		'says nothing when a failed $action returns after the Organization shell was left',
		async ({ action, initial, group }) => {
			store.load([...initial], 'org-1');
			const errorToast = vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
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
			endOrganizationLifetime();
			rejectRequest(new Error('Request from the left shell failed'));

			expect(await mutation).toBe(false);
			expect(errorToast).not.toHaveBeenCalled();
			store.load(['Charlie'], 'org-1');
			expect(store.list).toEqual(['Charlie']);
		}
	);

	it('accepts another new-Organization load while an old request is still pending', async () => {
		store.load(['Alpha'], 'org-1');
		let resolveRequest!: (response: { ok: boolean }) => void;
		vi.stubGlobal(
			'fetch',
			vi.fn(
				() =>
					new Promise((resolve) => {
						resolveRequest = resolve;
					})
			)
		);

		const oldPin = store.pin('Bravo');
		store.load(['Charlie'], 'org-2');
		store.load(['Delta'], 'org-2');
		expect(store.list).toEqual(['Delta']);

		resolveRequest({ ok: true });
		await oldPin;
	});

	it('keeps a fresh snapshot after switching away and back to the same Organization', async () => {
		store.load(['Alpha'], 'org-1');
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

		const oldPin = store.pin('Bravo');
		store.load(['Charlie'], 'org-2');
		store.load(['Bravo', 'Delta'], 'org-1');
		rejectRequest(new Error('Old request failed'));

		expect(await oldPin).toBe(false);
		expect(store.list).toEqual(['Bravo', 'Delta']);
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

	it.each([{ action: 'unpin', group: 'Bravo' }] as const)(
		'preserves a newer pin when an earlier $action fails',
		async ({ action, group }) => {
			store.load(['Alpha', 'Bravo'], 'org-1');
			let rejectFirst!: (error: Error) => void;
			let resolveSecond!: (response: { ok: boolean }) => void;
			vi.stubGlobal(
				'fetch',
				vi
					.fn()
					.mockImplementationOnce(
						() =>
							new Promise((_resolve, reject) => {
								rejectFirst = reject;
							})
					)
					.mockImplementationOnce(
						() =>
							new Promise((resolve) => {
								resolveSecond = resolve;
							})
					)
			);

			const first = store[action](group);
			const second = store.pin('Charlie');
			rejectFirst(new Error('Earlier request failed'));
			expect(await first).toBe(false);
			expect(store.list).toEqual(['Alpha', 'Bravo', 'Charlie']);

			resolveSecond({ ok: true });
			expect(await second).toBe(true);
			expect(store.list).toEqual(['Alpha', 'Bravo', 'Charlie']);
		}
	);

	describe('after a failed pin or unpin', () => {
		const jsonResponse = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) });

		it.each([
			{ action: 'pin', group: 'Charlie' },
			{ action: 'unpin', group: 'Bravo' }
		] as const)('adopts the server pins in order after a failed $action', async ({ action, group }) => {
			store.load(['Alpha', 'Bravo'], 'org-1');
			vi.stubGlobal(
				'fetch',
				vi.fn((_url: string, init?: RequestInit) =>
					init?.method === 'POST' || init?.method === 'DELETE'
						? Promise.reject(new Error('Write failed'))
						: Promise.resolve(jsonResponse(['Delta', 'Alpha']))
				)
			);

			expect(await store[action](group)).toBe(false);
			await vi.waitFor(() => expect(store.list).toEqual(['Delta', 'Alpha']));
		});

		it('keeps the local rollback and the toast when the reread fails', async () => {
			store.load(['Alpha', 'Bravo'], 'org-1');
			const errorToast = vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
			vi.stubGlobal(
				'fetch',
				vi.fn((_url: string, init?: RequestInit) =>
					init?.method === 'POST'
						? Promise.reject(new Error('Write failed'))
						: Promise.resolve({ ok: false, status: 500 })
				)
			);

			expect(await store.pin('Charlie')).toBe(false);
			expect(store.list).toEqual(['Alpha', 'Bravo']);
			expect(errorToast).toHaveBeenCalledTimes(1);
		});

		it('ignores the reread when another pin starts before it returns', async () => {
			store.load(['Alpha'], 'org-1');
			let resolveReread!: (response: unknown) => void;
			let resolveSecondWrite!: (response: unknown) => void;
			let writes = 0;
			vi.stubGlobal(
				'fetch',
				vi.fn((_url: string, init?: RequestInit) => {
					if (init?.method !== 'POST') return new Promise((resolve) => (resolveReread = resolve));
					if (writes++ === 0) return Promise.reject(new Error('Write failed'));
					return new Promise((resolve) => (resolveSecondWrite = resolve));
				})
			);

			const failed = store.pin('Bravo');
			await vi.waitFor(() => expect(resolveReread).toBeDefined());
			const second = store.pin('Charlie');
			resolveReread(jsonResponse(['Zulu']));
			expect(await failed).toBe(false);

			const discarded = resolveReread;
			resolveSecondWrite({ ok: true });
			expect(await second).toBe(true);
			await vi.waitFor(() => expect(resolveReread).not.toBe(discarded));
			expect(store.list).toEqual(['Alpha', 'Charlie']);
			resolveReread(jsonResponse(['Charlie', 'Alpha']));
			await vi.waitFor(() => expect(store.list).toEqual(['Charlie', 'Alpha']));
		});

		it('rereads once the last pin in flight settles', async () => {
			store.load(['Alpha'], 'org-1');
			let resolveSecondWrite!: (response: unknown) => void;
			let writes = 0;
			vi.stubGlobal(
				'fetch',
				vi.fn((_url: string, init?: RequestInit) => {
					if (init?.method !== 'POST') return Promise.resolve(jsonResponse(['Zulu']));
					if (writes++ === 0) return Promise.reject(new Error('Write failed'));
					return new Promise((resolve) => (resolveSecondWrite = resolve));
				})
			);

			const failed = store.pin('Bravo');
			const second = store.pin('Charlie');
			expect(await failed).toBe(false);
			expect(store.list).toEqual(['Alpha', 'Charlie']);

			resolveSecondWrite({ ok: true });
			expect(await second).toBe(true);
			await vi.waitFor(() => expect(store.list).toEqual(['Zulu']));
		});

		it('ignores the reread when the user moved to another Organization meanwhile', async () => {
			store.load(['Alpha'], 'org-1');
			let resolveReread!: (response: unknown) => void;
			vi.stubGlobal(
				'fetch',
				vi.fn((_url: string, init?: RequestInit) =>
					init?.method === 'POST'
						? Promise.reject(new Error('Write failed'))
						: new Promise((resolve) => (resolveReread = resolve))
				)
			);

			const failed = store.pin('Bravo');
			await vi.waitFor(() => expect(resolveReread).toBeDefined());
			store.load(['Charlie'], 'org-2');
			resolveReread(jsonResponse(['Zulu']));

			expect(await failed).toBe(false);
			expect(store.orgId).toBe('org-2');
			expect(store.list).toEqual(['Charlie']);
		});

		describe('when the saved pins change while the reread is out', () => {
			let rereads: ((response: unknown) => void)[];

			beforeEach(() => {
				rereads = [];
				let writes = 0;
				vi.stubGlobal(
					'fetch',
					vi.fn((_url: string, init?: RequestInit) => {
						if (!init?.method) return new Promise((resolve) => rereads.push(resolve));
						return writes++ === 0 ? Promise.reject(new Error('Write failed')) : Promise.resolve({ ok: true });
					})
				);
			});

			async function answerReread(index: number, pins: string[]) {
				await vi.waitFor(() => expect(rereads).toHaveLength(index + 1));
				rereads[index](jsonResponse(pins));
			}

			it.each([
				{ action: 'pin', group: 'Charlie', rolledBack: ['Alpha', 'Bravo'] },
				{ action: 'unpin', group: 'Bravo', rolledBack: ['Alpha', 'Bravo'] }
			] as const)('reports a failed $action while the reread is still out', async ({ action, group, rolledBack }) => {
				store.load(['Alpha', 'Bravo'], 'org-1');
				let outcome: boolean | undefined;
				void store[action](group).then((result) => (outcome = result));

				await vi.waitFor(() => expect(outcome).toBe(false));
				expect(store.list).toEqual(rolledBack);
				expect(rereads).toHaveLength(1);
			});

			it('rereads again when a pin settles before the first reread returns', async () => {
				store.load(['Alpha'], 'org-1');
				const failed = store.pin('Bravo');
				await vi.waitFor(() => expect(rereads).toHaveLength(1));
				expect(await store.pin('Charlie')).toBe(true);

				await answerReread(0, ['Zulu']);
				await answerReread(1, ['Alpha', 'Charlie']);

				expect(await failed).toBe(false);
				expect(store.list).toEqual(['Alpha', 'Charlie']);
			});

			it('keeps a newer saved snapshot over an older reread', async () => {
				store.load(['Alpha'], 'org-1');
				const failed = store.pin('Bravo');
				await vi.waitFor(() => expect(rereads).toHaveLength(1));
				store.load(['Delta', 'Alpha'], 'org-1');

				await answerReread(0, ['Alpha']);
				await answerReread(1, ['Delta', 'Alpha']);

				expect(await failed).toBe(false);
				expect(store.list).toEqual(['Delta', 'Alpha']);
			});

			it('does not bring back the pin of a Group deleted meanwhile', async () => {
				store.load(['Alpha', 'Bravo'], 'org-1');
				const failed = store.pin('Charlie');
				await vi.waitFor(() => expect(rereads).toHaveLength(1));
				store.forgetGroup('Bravo');

				await answerReread(0, ['Alpha', 'Bravo']);
				await answerReread(1, ['Alpha']);

				expect(await failed).toBe(false);
				expect(store.list).toEqual(['Alpha']);
			});

			it('does not bring back the failed pin of a Group deleted meanwhile', async () => {
				store.load(['Alpha'], 'org-1');
				const failed = store.pin('Bravo');
				await vi.waitFor(() => expect(rereads).toHaveLength(1));
				store.forgetGroup('Bravo');

				await answerReread(0, ['Alpha', 'Bravo']);
				await answerReread(1, ['Alpha']);

				expect(await failed).toBe(false);
				expect(store.list).toEqual(['Alpha']);
			});
		});
	});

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

	it('keeps an early pin through many later pin changes while an older snapshot is pending', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }));
		const requested = confirmedSequence();
		await store.pin('Alpha');
		for (let round = 0; round < 30; round += 1) {
			await store.pin('Bravo');
			await store.unpin('Bravo');
		}

		store.load([], 'org-1', requested);
		expect(store.list).toEqual(['Alpha']);
	});

	it('keeps a pin an open snapshot still needs after the retention window passes', async () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }));
			const read = store.beginRead(confirmedSequence());
			await store.pin('Alpha');
			vi.advanceTimersByTime(CONFIRMED_CHANGE_RETENTION_MS + 1);
			await store.pin('Bravo');
			await store.unpin('Bravo');

			read.apply([], 'org-1');
			read.close();
			expect(store.list).toEqual(['Alpha']);
		} finally {
			vi.useRealTimers();
		}
	});

	it('refuses a snapshot whose request left before a change it needs was pruned', async () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }));
			const requested = confirmedSequence();
			await store.pin('Alpha');
			vi.advanceTimersByTime(CONFIRMED_CHANGE_RETENTION_MS + 1);
			await store.pin('Bravo');

			const read = store.beginRead(requested);
			expect(() => read.apply([], 'org-1')).toThrow(SnapshotTooOldError);
			read.close();
			expect(store.list).toEqual(['Alpha', 'Bravo']);
		} finally {
			vi.useRealTimers();
		}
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

	it('forgets a deleted Group pin and keeps the rest in order', () => {
		store.load(['group-hq', 'group-2', 'group-weapons'], 'org-1');

		store.forgetGroup('group-2');
		expect(store.list).toEqual(['group-hq', 'group-weapons']);
		store.forgetGroup('group-mortars');
		expect(store.list).toEqual(['group-hq', 'group-weapons']);
	});
});
