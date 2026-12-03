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
	let startLoadingCount = 0;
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
		startLoading() {
			startLoadingCount += 1;
			store.startLoading();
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
		get loading() {
			return store.loading;
		},
		get loadCount() {
			return loadCount;
		},
		get startLoadingCount() {
			return startLoadingCount;
		},
		store
	};
}

export function testValueSnapshots<V>(initial: V) {
	let value = initial;
	let orgId = '';
	let loading = false;
	let loadCount = 0;
	let startLoadingCount = 0;
	const load = (next: V, nextOrgId: string) => {
		loadCount += 1;
		value = next;
		orgId = nextOrgId;
		loading = false;
	};
	return {
		get orgId() {
			return orgId;
		},
		get items() {
			return value;
		},
		get loading() {
			return loading;
		},
		get loadCount() {
			return loadCount;
		},
		get startLoadingCount() {
			return startLoadingCount;
		},
		load,
		startLoading() {
			startLoadingCount += 1;
			loading = true;
		},
		beginSnapshot: (): SnapshotRead<V> => ({ apply: load, close() {} })
	};
}
