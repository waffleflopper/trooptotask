import { personnelTrainingsStore } from './stores/personnelTrainings.svelte';
import { trainingRankCatalogStore } from './stores/rankCatalog.svelte';
import { trainingViewsStore } from './stores/trainingViews.svelte';
import type { PersonnelTraining, TrainingType, TrainingView } from './training.types';
import type { Group, Personnel, RankCatalogEntry } from '$features/personnel/contracts';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import {
	createFeatureLaneWorkspaceHydrator,
	snapshotDescriptor,
	type FeatureLaneHydrationOptions,
	type LaneSnapshotEntry
} from '$lib/utils/featureLaneWorkspaceHydration.svelte';
import { collectionSnapshots, type CollectionSnapshots, type SnapshotTarget } from '$lib/stores/core';
import type { TrainingWorkspaceHydration, TrainingWorkspaceReadiness } from './contracts';
import { trainingReadinessSnapshots, trainingTypeSnapshots } from './webSources.svelte';

type ReplacingSnapshots<V> = SnapshotTarget<V> & { load(value: V, orgId: string): void };

export interface TrainingHydrationStores {
	personnelStore: CollectionSnapshots<Personnel>;
	groupsStore: CollectionSnapshots<Group>;
	trainingTypesStore: CollectionSnapshots<TrainingType>;
	trainingViewsStore: CollectionSnapshots<TrainingView>;
	personnelTrainingsStore: CollectionSnapshots<PersonnelTraining>;
	pinnedGroupsStore: ReplacingSnapshots<string[]>;
	rankCatalogStore: ReplacingSnapshots<RankCatalogEntry[]>;
	readinessStore: SnapshotTarget<TrainingWorkspaceReadiness> & { clear(): void };
}

export interface TrainingWorkspaceHydrator {
	hydrate(
		hydration?: TrainingWorkspaceHydration,
		stores?: TrainingHydrationStores,
		options?: FeatureLaneHydrationOptions
	): Promise<void>;
	reset(): void;
	/** Drop pending hydration and this Organization's lane rows after access is denied. */
	restrict(stores?: TrainingHydrationStores): void;
}

const defaultTrainingHydrationStores: TrainingHydrationStores = {
	personnelStore: personnelRosterSnapshots,
	groupsStore: groupCatalogSnapshots,
	trainingTypesStore: trainingTypeSnapshots,
	trainingViewsStore: collectionSnapshots(trainingViewsStore),
	personnelTrainingsStore: collectionSnapshots(personnelTrainingsStore),
	pinnedGroupsStore: pinnedGroupsSnapshots,
	rankCatalogStore: {
		get orgId() {
			return trainingRankCatalogStore.orgId;
		},
		load: (items, orgId) => trainingRankCatalogStore.load(items, orgId),
		startLoading: () => trainingRankCatalogStore.startLoading(),
		beginSnapshot: () => ({ apply: (items, orgId) => trainingRankCatalogStore.load(items, orgId), close() {} })
	},
	readinessStore: trainingReadinessSnapshots
};

export function createTrainingWorkspaceHydrator(): TrainingWorkspaceHydrator {
	const hydrationTargets = createFeatureLaneWorkspaceHydrator({ logTag: 'training-hydration' });

	return {
		reset() {
			hydrationTargets.reset();
		},

		restrict(stores: TrainingHydrationStores = defaultTrainingHydrationStores) {
			hydrationTargets.reset();
			const { readinessStore, ...rowStores } = stores;
			readinessStore.clear();
			for (const store of Object.values(rowStores)) store.load([], '');
		},

		async hydrate(
			hydration?: TrainingWorkspaceHydration,
			stores: TrainingHydrationStores = defaultTrainingHydrationStores,
			options?: FeatureLaneHydrationOptions
		): Promise<void> {
			if (!hydration) return;
			const { orgId, confirmedChangesByTab } = hydration;
			const lane = <V, T>(entry: LaneSnapshotEntry<V, T>) => snapshotDescriptor(entry, orgId, confirmedChangesByTab);
			const descriptors = [
				lane({ name: 'personnel', snapshot: hydration.personnel, target: stores.personnelStore }),
				lane({ name: 'groups', snapshot: hydration.groups, target: stores.groupsStore }),
				lane({ name: 'trainingTypes', snapshot: hydration.trainingTypes, target: stores.trainingTypesStore }),
				lane({ name: 'trainingViews', snapshot: hydration.trainingViews, target: stores.trainingViewsStore }),
				lane({
					name: 'personnelTrainings',
					snapshot: hydration.personnelTrainings,
					target: stores.personnelTrainingsStore
				}),
				lane({ name: 'pinnedGroups', snapshot: hydration.pinnedGroups, target: stores.pinnedGroupsStore })
			];
			if (hydration.rankCatalog) {
				descriptors.push(
					lane({ name: 'rankCatalog', snapshot: hydration.rankCatalog, target: stores.rankCatalogStore })
				);
			}
			if (hydration.readiness) {
				descriptors.push(lane({ name: 'readiness', snapshot: hydration.readiness, target: stores.readinessStore }));
			}

			await hydrationTargets.applyDescriptors(orgId, descriptors, options);
		}
	};
}

export const trainingWorkspaceHydrator = createTrainingWorkspaceHydrator();
