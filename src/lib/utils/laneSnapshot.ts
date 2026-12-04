export interface SnapshotDateRange {
	rangeStart: string;
	rangeEnd: string;
}

export interface LaneSnapshot<V> {
	snapshotKey: string;
	items: V | Promise<V>;
	range?: SnapshotDateRange;
}

export type DatedLaneSnapshot<V> = LaneSnapshot<V> & { range: SnapshotDateRange };

export type ConfirmedChangesByTab = Record<string, number>;
