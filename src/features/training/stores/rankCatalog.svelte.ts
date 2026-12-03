import type { RankCatalogEntry } from '$features/personnel/contracts';
import type { SnapshotRead, SnapshotTarget } from '$lib/stores/core';

let items = $state.raw<RankCatalogEntry[]>([]);
let orgId = $state('');

export const trainingRankCatalogStore = {
	get items(): RankCatalogEntry[] {
		return items;
	},

	get orgId(): string {
		return orgId;
	},

	load(nextItems: RankCatalogEntry[], nextOrgId: string): void {
		items = nextItems;
		orgId = nextOrgId;
	}
};

export const trainingRankCatalogSnapshots = {
	get orgId() {
		return orgId;
	},
	beginSnapshot(): SnapshotRead<RankCatalogEntry[]> {
		return { apply: (value, valueOrgId) => trainingRankCatalogStore.load(value, valueOrgId), close() {} };
	},
	unload: () => trainingRankCatalogStore.load([], '')
} satisfies SnapshotTarget<RankCatalogEntry[]>;
