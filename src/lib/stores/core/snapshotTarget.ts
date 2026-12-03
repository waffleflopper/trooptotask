import type { SnapshotDateRange } from '$lib/utils/laneSnapshot';
import type { Store } from './createStore.svelte';

export interface SnapshotLoadOptions<T> {
	range?: SnapshotDateRange;
	overrideCoverage?: (item: T) => boolean;
}

/** One snapshot on its way into a store. Close it once the snapshot is applied, superseded or failed. */
export interface SnapshotRead<V, T = never> {
	/**
	 * Applies a snapshot of `orgId`. While the store still holds that Organization, the snapshot replaces only what it
	 * covers, and every change the store confirmed after the request left is applied on top.
	 */
	apply(value: V, orgId: string, options?: SnapshotLoadOptions<T>): void;
	close(): void;
}

export interface SnapshotTarget<V, T = never> {
	readonly orgId: string;
	readonly loadVersion?: number;
	/** Begin before the request leaves, or pass the confirmed sequence the request carried. */
	beginSnapshot(since?: number): SnapshotRead<V, T>;
	/** Empties the store and leaves it belonging to no Organization. */
	unload(): void;
	/** Runs when the Lane workspace that fills this store leaves the screen. */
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
