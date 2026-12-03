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

/** The confirmed-change sequence each tab's cookie carried on one request. */
export type ConfirmedChangesByTab = Record<string, number>;
