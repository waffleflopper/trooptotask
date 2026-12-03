import { ictTasksStore } from './stores/ictTasks.svelte';
import { personnelIctCompletionsStore } from './stores/personnelIctCompletions.svelte';
import type { IctTask, PersonnelIctCompletion } from './criticalTasks.types';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import type { Group, Personnel } from '$features/personnel/contracts';
import {
	createFeatureLaneWorkspaceHydrator,
	snapshotDescriptor,
	type FeatureLaneHydrationOptions,
	type LaneSnapshotEntry
} from '$lib/utils/featureLaneWorkspaceHydration.svelte';
import { collectionSnapshots, type CollectionSnapshots, type SnapshotTarget } from '$lib/stores/core';
import type { CriticalTasksWorkspaceHydration } from './contracts';

export {
	criticalTasksWorkspaceStatus,
	markCriticalTasksWorkspacePending,
	markCriticalTasksWorkspaceResolved,
	markCriticalTasksWorkspaceRejected,
	resetCriticalTasksWorkspaceStatus
} from './criticalTasksWorkspaceStatus.svelte';

export interface CriticalTasksHydrationStores {
	personnelStore: CollectionSnapshots<Personnel>;
	groupsStore: CollectionSnapshots<Group>;
	pinnedGroupsStore: SnapshotTarget<string[]> & { load(groupIds: string[], orgId: string): void };
	ictTasksStore: CollectionSnapshots<IctTask>;
	personnelIctCompletionsStore: CollectionSnapshots<PersonnelIctCompletion>;
}

export interface CriticalTasksWorkspaceHydrator {
	hydrate(
		hydration?: CriticalTasksWorkspaceHydration,
		stores?: CriticalTasksHydrationStores,
		options?: FeatureLaneHydrationOptions
	): Promise<void>;
	reset(): void;
	/** Drop pending hydration and this Organization's lane rows after access is denied. */
	restrict(stores?: CriticalTasksHydrationStores): void;
}

const defaultCriticalTasksHydrationStores: CriticalTasksHydrationStores = {
	personnelStore: personnelRosterSnapshots,
	groupsStore: groupCatalogSnapshots,
	pinnedGroupsStore: pinnedGroupsSnapshots,
	ictTasksStore: collectionSnapshots(ictTasksStore),
	personnelIctCompletionsStore: collectionSnapshots(personnelIctCompletionsStore)
};

export function createCriticalTasksWorkspaceHydrator(): CriticalTasksWorkspaceHydrator {
	const hydrationTargets = createFeatureLaneWorkspaceHydrator({ logTag: 'critical-tasks-hydration' });

	return {
		reset() {
			hydrationTargets.reset();
		},

		restrict(stores: CriticalTasksHydrationStores = defaultCriticalTasksHydrationStores) {
			hydrationTargets.reset();
			for (const store of Object.values(stores)) store.load([], '');
		},

		async hydrate(
			hydration?: CriticalTasksWorkspaceHydration,
			stores: CriticalTasksHydrationStores = defaultCriticalTasksHydrationStores,
			options?: FeatureLaneHydrationOptions
		): Promise<void> {
			if (!hydration) return;
			const { orgId, confirmedChangesByTab } = hydration;
			const lane = <V, T>(entry: LaneSnapshotEntry<V, T>) => snapshotDescriptor(entry, orgId, confirmedChangesByTab);
			const descriptors = [
				lane({ name: 'personnel', snapshot: hydration.personnel, target: stores.personnelStore }),
				lane({ name: 'groups', snapshot: hydration.groups, target: stores.groupsStore }),
				lane({ name: 'pinnedGroups', snapshot: hydration.pinnedGroups, target: stores.pinnedGroupsStore }),
				lane({ name: 'ictTasks', snapshot: hydration.ictTasks, target: stores.ictTasksStore }),
				lane({
					name: 'personnelIctCompletions',
					snapshot: hydration.personnelIctCompletions,
					target: stores.personnelIctCompletionsStore
				})
			];

			await hydrationTargets.applyDescriptors(orgId, descriptors, options);
		}
	};
}

export const criticalTasksWorkspaceHydrator = createCriticalTasksWorkspaceHydrator();
