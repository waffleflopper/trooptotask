import type { SnapshotDateRange } from '$lib/utils/laneSnapshot';
import type { Store } from './createStore.svelte';

export interface SnapshotLoadOptions<T> {
	range?: SnapshotDateRange;
	overrideCoverage?: (item: T) => boolean;
}

export interface SnapshotRead<V, T = never> {
	apply(value: V, orgId: string, options?: SnapshotLoadOptions<T>): void;
	close(): void;
}

export interface SnapshotTarget<V, T = never> {
	readonly orgId: string;
	readonly loadVersion?: number;
	beginSnapshot(since?: number): SnapshotRead<V, T>;
	unload(): void;
	leave?(): void;
}

const everyRow = () => true;

export function storeSnapshotRead<T extends { id: string }, V>(
	store: Pick<Store<T>, 'orgId' | 'beginRead'>,
	since: number | undefined,
	apply: (rows: T[], value: V, orgId: string) => void,
	rowsOf: (value: V) => T[],
	coversRange?: (range: SnapshotDateRange) => (item: T) => boolean
): SnapshotRead<V, T> {
	const read = store.beginRead(since);
	return {
		apply(value, orgId, { range, overrideCoverage } = {}) {
			const rows = rowsOf(value);
			const coverage = overrideCoverage ?? (range && coversRange ? coversRange(range) : everyRow);
			apply(store.orgId === orgId ? read.reconcile(rows, coverage) : rows, value, orgId);
		},
		close: read.close
	};
}

export interface CollectionSnapshots<T extends { id: string }> extends SnapshotTarget<T[], T> {
	load(items: T[], orgId: string): void;
}

export function collectionSnapshots<T extends { id: string }>(
	store: Pick<Store<T>, 'orgId' | 'loadVersion' | 'load' | 'beginRead'>,
	coversRange?: (range: SnapshotDateRange) => (item: T) => boolean
): CollectionSnapshots<T> {
	return {
		load: (items, orgId) => store.load(items, orgId),
		get orgId() {
			return store.orgId;
		},
		get loadVersion() {
			return store.loadVersion;
		},
		unload: () => store.load([], ''),
		beginSnapshot: (since) =>
			storeSnapshotRead<T, T[]>(
				store,
				since,
				(rows, _value, orgId) => store.load(rows, orgId),
				(value) => value,
				coversRange
			)
	};
}
