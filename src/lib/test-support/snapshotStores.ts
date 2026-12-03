import {
	collectionSnapshots,
	createMockAdapter,
	createStore,
	type ApiAdapter,
	type SnapshotRead
} from '$lib/stores/core';

export function testCollectionSnapshots<T extends { id: string }>({
	coversRange,
	adapter = createMockAdapter<T>({})
}: {
	coversRange?: Parameters<typeof collectionSnapshots<T>>[1];
	adapter?: ApiAdapter<T>;
} = {}) {
	const store = createStore<T>({ resource: 'test-rows', adapter });
	let loadCount = 0;
	const counted = {
		get orgId() {
			return store.orgId;
		},
		get loadVersion() {
			return store.loadVersion;
		},
		load(items: T[], orgId: string) {
			loadCount += 1;
			store.load(items, orgId);
		},
		beginRead: (since?: number) => store.beginRead(since)
	};
	const target = collectionSnapshots<T>(counted, coversRange);
	return {
		...target,
		get orgId() {
			return store.orgId;
		},
		get loadVersion() {
			return store.loadVersion;
		},
		get items() {
			return store.items;
		},
		get loadCount() {
			return loadCount;
		},
		store
	};
}

export function testValueSnapshots<V>(initial: V) {
	let value = initial;
	let orgId = '';
	let loadCount = 0;
	const load = (next: V, nextOrgId: string) => {
		loadCount += 1;
		value = next;
		orgId = nextOrgId;
	};
	return {
		get orgId() {
			return orgId;
		},
		get items() {
			return value;
		},
		get loadCount() {
			return loadCount;
		},
		load,
		unload: () => load(initial, ''),
		beginSnapshot: (): SnapshotRead<V> => ({ apply: load, close() {} })
	};
}
