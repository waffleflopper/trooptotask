import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStore } from './createStore.svelte';
import type { Store } from './createStore.svelte';
import { createMockAdapter } from './ports';
import type { ApiAdapter, BatchApiAdapter } from './ports';
import type { BeforeAddHook } from './optimistic';
import { settles } from '$lib/test-support/settles';

interface TestItem {
	id: string;
	name: string;
	sortOrder?: number;
}

describe('createStore', () => {
	function makeAdapter(overrides: Partial<ApiAdapter<TestItem>> = {}): ApiAdapter<TestItem> {
		return createMockAdapter<TestItem>({
			create: async (data) => ({ id: 'server-1', ...data }) as TestItem,
			update: async (id, data) => ({ id, name: 'default', ...data }) as TestItem,
			remove: async () => 'deleted',
			...overrides
		});
	}

	function makeStore(
		config: {
			adapterOverrides?: Partial<ApiAdapter<TestItem>>;
			beforeAdd?: BeforeAddHook<TestItem>;
		} = {}
	) {
		return createStore<TestItem>({
			resource: 'test-items',
			adapter: makeAdapter(config.adapterOverrides),
			beforeAdd: config.beforeAdd
		});
	}

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	describe('add', () => {
		it('should rollback on adapter error', async () => {
			const existing: TestItem = { id: '1', name: 'Existing' };
			const store = makeStore({
				adapterOverrides: {
					create: async () => {
						throw new Error('Network error');
					}
				}
			});
			store.load([existing], 'org-1');

			await expect(store.add({ name: 'New' })).rejects.toThrow('Network error');
			expect(store.items).toEqual([existing]);
		});
	});

	describe('updateOrThrow', () => {
		it('rejects with the adapter error, restores the item and leaves error reporting to the caller', async () => {
			const original: TestItem = { id: '1', name: 'Original' };
			const onError = vi.fn();
			const store = createStore<TestItem>({
				resource: 'test-items',
				adapter: makeAdapter({
					update: async () => {
						throw new Error('We could not confirm that this was saved.');
					}
				}),
				onError
			});
			store.load([original], 'org-1');

			await expect(store.updateOrThrow('1', { name: 'Changed' })).rejects.toThrow(
				'We could not confirm that this was saved.'
			);
			expect(store.items).toEqual([original]);
			expect(store.busy).toBe(false);
			expect(onError).not.toHaveBeenCalled();
		});
	});

	describe('remove', () => {
		it('restores the item when removal is refused', async () => {
			const item: TestItem = { id: '1', name: 'Alpha' };
			const store = makeStore({
				adapterOverrides: { remove: async () => 'not-saved' }
			});
			store.load([item], 'org-1');

			const result = await store.remove('1');

			expect(result).toBe('not-saved');
			expect(store.items).toEqual([item]);
		});
	});

	describe('beforeAdd (upsert)', () => {
		it('should restore displaced item on rollback', async () => {
			const displaced: TestItem = { id: '1', name: 'Alpha' };
			const store = makeStore({
				adapterOverrides: {
					create: async () => {
						throw new Error('fail');
					}
				},
				beforeAdd(items, data) {
					const found = items.find((i) => i.name === data.name);
					return {
						items: items.filter((i) => i.name !== data.name),
						displaced: found
					};
				}
			});
			store.load([displaced], 'org-1');

			await expect(store.add({ name: 'Alpha' })).rejects.toThrow('fail');
			expect(store.items).toEqual([displaced]);
		});
	});

	describe('load during in-flight mutations (issue #113)', () => {
		it('should not clobber optimistic add when load is called mid-flight', async () => {
			let resolveCreate!: (value: TestItem) => void;
			const createPromise = new Promise<TestItem>((resolve) => {
				resolveCreate = resolve;
			});

			const store = makeStore({
				adapterOverrides: { create: () => createPromise }
			});
			store.load([{ id: '1', name: 'Existing' }], 'org-1');

			const addPromise = store.add({ name: 'New' });

			expect(store.items.length).toBe(2);
			expect(store.items.some((i) => i.name === 'New')).toBe(true);

			store.load([{ id: '1', name: 'Existing' }], 'org-1');
			expect(store.items.some((i) => i.name === 'New')).toBe(true);

			resolveCreate({ id: 'server-1', name: 'New' });
			await addPromise;

			expect(store.items).toEqual([
				{ id: '1', name: 'Existing' },
				{ id: 'server-1', name: 'New' }
			]);
		});

		it('should not clobber optimistic remove when load is called mid-flight', async () => {
			let resolveRemove!: (value: 'deleted') => void;
			const removePromise = new Promise<'deleted'>((resolve) => {
				resolveRemove = resolve;
			});

			const store = makeStore({
				adapterOverrides: { remove: () => removePromise }
			});
			store.load(
				[
					{ id: '1', name: 'Alpha' },
					{ id: '2', name: 'Bravo' }
				],
				'org-1'
			);

			const removeP = store.remove('1');

			expect(store.items.length).toBe(1);
			expect(store.items[0].id).toBe('2');

			store.load(
				[
					{ id: '1', name: 'Alpha' },
					{ id: '2', name: 'Bravo' }
				],
				'org-1'
			);
			expect(store.items.length).toBe(1);

			resolveRemove('deleted');
			await removeP;

			expect(store.items).toEqual([{ id: '2', name: 'Bravo' }]);
		});

		it('keeps a new organization row when the old organization remove finishes later', async () => {
			let resolveRemove!: (result: 'deleted') => void;
			const store = makeStore({
				adapterOverrides: {
					remove: () =>
						new Promise((resolve) => {
							resolveRemove = resolve;
						})
				}
			});
			store.load([{ id: 'shared-id', name: 'Old Org Group' }], 'org-1');
			const pendingRemove = store.remove('shared-id');
			store.load([{ id: 'shared-id', name: 'New Org Group' }], 'org-2');

			resolveRemove('deleted');
			expect(await settles(pendingRemove)).toBe(false);
			expect(store.items).toEqual([{ id: 'shared-id', name: 'New Org Group' }]);
		});

		it('ignores an old organization remove rejection after switching organizations', async () => {
			let rejectRemove!: (error: Error) => void;
			const store = makeStore({
				adapterOverrides: {
					remove: () =>
						new Promise((_resolve, reject) => {
							rejectRemove = reject;
						})
				}
			});
			store.load([{ id: 'shared-id', name: 'Old Org Group' }], 'org-1');
			const pendingRemove = store.remove('shared-id');
			store.load([{ id: 'shared-id', name: 'New Org Group' }], 'org-2');

			rejectRemove(new Error('Old request failed'));
			expect(await settles(pendingRemove)).toBe(false);
			expect(store.items).toEqual([{ id: 'shared-id', name: 'New Org Group' }]);
		});

		const lateOperations = {
			add: { start: (store: Store<TestItem>) => store.add({ name: 'New' }), adapter: 'create' },
			addBatch: { start: (store: Store<TestItem>) => store.addBatch([{ name: 'New' }]), adapter: 'create' },
			update: { start: (store: Store<TestItem>) => store.update('shared-id', { name: 'Renamed' }), adapter: 'update' },
			updateOrThrow: {
				start: (store: Store<TestItem>) => store.updateOrThrow('shared-id', { name: 'Renamed' }),
				adapter: 'update'
			},
			remove: { start: (store: Store<TestItem>) => store.remove('shared-id'), adapter: 'remove' },
			removeBatch: { start: (store: Store<TestItem>) => store.removeBatch(['shared-id']), adapter: 'remove' }
		} as const;

		for (const [name, operation] of Object.entries(lateOperations)) {
			for (const outcome of ['resolve', 'reject'] as const) {
				it(`never settles or reports a ${name} that ${outcome}s after switching Organizations`, async () => {
					let settle!: { resolve: (value: unknown) => void; reject: (error: Error) => void };
					const onError = vi.fn();
					const store = createStore<TestItem>({
						resource: 'test-items',
						adapter: makeAdapter({
							[operation.adapter]: () => new Promise((resolve, reject) => (settle = { resolve, reject }))
						}),
						onError
					});
					store.load([{ id: 'shared-id', name: 'Old Org Group' }], 'org-1');
					const pending = operation.start(store);
					store.load([{ id: 'shared-id', name: 'New Org Group' }], 'org-2');

					if (outcome === 'resolve')
						settle.resolve(operation.adapter === 'remove' ? 'deleted' : { id: 'saved', name: 'New' });
					else settle.reject(new Error('Old request failed'));

					expect(await settles(pending)).toBe(false);
					expect(store.items).toEqual([{ id: 'shared-id', name: 'New Org Group' }]);
					expect(store.busy).toBe(false);
					expect(onError).not.toHaveBeenCalled();
				});
			}
		}
	});

	describe('addBatch', () => {
		function makeBatchAdapter(overrides: Partial<BatchApiAdapter<TestItem>> = {}): BatchApiAdapter<TestItem> {
			return {
				create: async (data) => ({ id: 'server-1', ...data }) as TestItem,
				update: async (id, data) => ({ id, name: 'default', ...data }) as TestItem,
				remove: async () => 'deleted',
				createBatch: async (items) => items.map((d, i) => ({ id: `server-${i}`, ...d }) as TestItem),
				...overrides
			};
		}

		it('rolls back every temp item and rejects with the batch failure', async () => {
			const existing: TestItem = { id: '1', name: 'Existing' };
			const batchAdapter = makeBatchAdapter({
				createBatch: async () => {
					throw new Error('batch fail');
				}
			});
			const store = createStore<TestItem>({
				resource: 'test-items',
				adapter: batchAdapter,
				batchAdapter
			});
			store.load([existing], 'org-1');

			await expect(store.addBatch([{ name: 'New1' }, { name: 'New2' }])).rejects.toThrow('batch fail');
			expect(store.items).toEqual([existing]);
		});
	});

	describe('removeBatch', () => {
		function makeBatchAdapter(overrides: Partial<BatchApiAdapter<TestItem>> = {}): BatchApiAdapter<TestItem> {
			return {
				create: async (data) => ({ id: 'server-1', ...data }) as TestItem,
				update: async (id, data) => ({ id, name: 'default', ...data }) as TestItem,
				remove: async () => 'deleted',
				createBatch: async (items) => items.map((d, i) => ({ id: `server-${i}`, ...d }) as TestItem),
				removeBatch: async (ids) => ({ deleted: ids.length, completedIds: ids }),
				...overrides
			};
		}

		it('reports the adapter count when fewer rows were deleted than requested', async () => {
			const batchAdapter = makeBatchAdapter({ removeBatch: async (ids) => ({ deleted: 1, completedIds: ids }) });
			const store = createStore<TestItem>({ resource: 'test-items', adapter: batchAdapter, batchAdapter });
			store.load(
				[
					{ id: '1', name: 'Alpha' },
					{ id: '2', name: 'Bravo' },
					{ id: '3', name: 'Charlie' }
				],
				'org-1'
			);

			const result = await store.removeBatch(['1', '2', '3']);

			expect(result).toEqual({ kind: 'removed', deleted: 1 });
			expect(store.items).toEqual([]);
		});

		it('removes only the completed IDs locally and reports a partial result', async () => {
			const batchAdapter = makeBatchAdapter({
				removeBatch: async () => ({ deleted: 2, completedIds: ['1', '2'] })
			});
			const store = createStore<TestItem>({ resource: 'test-items', adapter: batchAdapter, batchAdapter });
			store.load(
				[
					{ id: '1', name: 'Alpha' },
					{ id: '2', name: 'Bravo' },
					{ id: '3', name: 'Charlie' }
				],
				'org-1'
			);

			const result = await store.removeBatch(['1', '2', '3']);

			expect(result).toEqual({ kind: 'partial', deleted: 2, completedIds: ['1', '2'] });
			expect(store.items).toEqual([{ id: '3', name: 'Charlie' }]);
		});
	});

	describe('concurrent mutation regression', () => {
		it('should preserve update B when concurrent update A fails', async () => {
			let rejectA!: (err: Error) => void;
			const promiseA = new Promise<TestItem>((_resolve, reject) => {
				rejectA = reject;
			});

			let resolveB!: (value: TestItem) => void;
			const promiseB = new Promise<TestItem>((resolve) => {
				resolveB = resolve;
			});

			let callCount = 0;
			const store = makeStore({
				adapterOverrides: {
					update: () => {
						callCount++;
						return callCount === 1 ? promiseA : promiseB;
					}
				}
			});
			store.load(
				[
					{ id: '1', name: 'Alice' },
					{ id: '2', name: 'Bob' }
				],
				'org-1'
			);

			const updateA = store.update('1', { name: 'Alicia' });
			const updateB = store.update('2', { name: 'Bobby' });

			expect(store.items.find((i) => i.id === '1')?.name).toBe('Alicia');
			expect(store.items.find((i) => i.id === '2')?.name).toBe('Bobby');

			rejectA(new Error('network error'));
			await updateA;

			expect(store.items.find((i) => i.id === '1')?.name).toBe('Alice');
			expect(store.items.find((i) => i.id === '2')?.name).toBe('Bobby');

			resolveB({ id: '2', name: 'Bobby' });
			await updateB;

			expect(store.items).toEqual([
				{ id: '1', name: 'Alice' },
				{ id: '2', name: 'Bobby' }
			]);
		});
	});

	describe('beginRead', () => {
		const all = () => true;

		it('keeps changes an older open read still needs after a newer read closes', async () => {
			const store = makeStore();
			store.load([{ id: 'a', name: 'A' }], 'org-1');
			const older = store.beginRead();
			await store.add({ name: 'Saved' });
			const newer = store.beginRead();
			newer.close();

			expect(older.reconcile([{ id: 'a', name: 'A' }], all)).toEqual([
				{ id: 'a', name: 'A' },
				{ id: 'server-1', name: 'Saved' }
			]);
		});

		it('keeps a delete whose confirmation arrives after a newer read already removed the row', async () => {
			let acknowledge!: () => void;
			const store = makeStore({
				adapterOverrides: { remove: () => new Promise((resolve) => (acknowledge = () => resolve('deleted'))) }
			});
			store.load([{ id: 'a', name: 'A' }], 'org-1');
			const older = store.beginRead();
			const deleting = store.remove('a');
			const newer = store.beginRead();
			store.load(newer.reconcile([], all), 'org-1');
			newer.close();
			acknowledge();
			await deleting;

			expect(older.reconcile([{ id: 'a', name: 'A' }], all)).toEqual([]);
		});

		it('forgets changes from an Organization the store has left', async () => {
			const store = makeStore();
			store.load([{ id: 'a', name: 'A' }], 'org-1');
			const read = store.beginRead();
			await store.remove('a');
			store.load([], 'org-2');

			expect(read.reconcile([{ id: 'b', name: 'B' }], all)).toEqual([{ id: 'b', name: 'B' }]);
		});
	});
});
