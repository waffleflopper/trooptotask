import type { Group } from '$features/personnel/contracts';
import {
	createFeatureLaneWorkspaceHydrator,
	snapshotDescriptor,
	type LaneSnapshotEntry
} from '$lib/utils/featureLaneWorkspaceHydration.svelte';
import type { CollectionSnapshots, SnapshotTarget } from '$lib/stores/core';
import type { Personnel } from './personnel.types';
import type { PersonnelCalendarStatusSnapshot } from '$features/personnel/contracts';
import type { PersonnelWorkspaceHydration } from './contracts';

export interface PersonnelHydrationStores {
	personnelStore: CollectionSnapshots<Personnel>;
	groupsStore: CollectionSnapshots<Group>;
	statusTypesStore: CollectionSnapshots<PersonnelCalendarStatusSnapshot>;
	pinnedGroupsStore: SnapshotTarget<string[]> & { load(groupIds: string[], orgId: string): void };
}

export interface PersonnelWorkspaceHydrator {
	hydrate(hydration: PersonnelWorkspaceHydration | undefined, stores: PersonnelHydrationStores): Promise<void>;
	reset(): void;
	/** Drop pending hydration and this Organization's roster rows after access is denied. */
	restrict(stores: PersonnelHydrationStores): void;
}

export function createPersonnelWorkspaceHydrator(): PersonnelWorkspaceHydrator {
	const hydrationTargets = createFeatureLaneWorkspaceHydrator({ logTag: 'personnel-hydration' });

	return {
		reset() {
			hydrationTargets.reset();
		},

		restrict(stores: PersonnelHydrationStores) {
			hydrationTargets.reset();
			for (const store of Object.values(stores)) store.load([], '');
		},

		async hydrate(hydration: PersonnelWorkspaceHydration | undefined, stores: PersonnelHydrationStores): Promise<void> {
			if (!hydration) return;
			const { orgId, confirmedChangesByTab } = hydration;
			const lane = <V, T>(entry: LaneSnapshotEntry<V, T>) => snapshotDescriptor(entry, orgId, confirmedChangesByTab);
			const descriptors = [
				lane({ name: 'personnel', snapshot: hydration.personnel, target: stores.personnelStore }),
				lane({ name: 'groups', snapshot: hydration.groups, target: stores.groupsStore }),
				lane({ name: 'statusTypes', snapshot: hydration.statusTypes, target: stores.statusTypesStore }),
				lane({ name: 'pinnedGroups', snapshot: hydration.pinnedGroups, target: stores.pinnedGroupsStore })
			];

			await hydrationTargets.applyDescriptors(orgId, descriptors);
		}
	};
}

export const personnelWorkspaceHydrator = createPersonnelWorkspaceHydrator();
