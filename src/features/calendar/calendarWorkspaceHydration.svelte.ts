import { createContext } from 'svelte';
import {
	calendarAssignmentsSnapshots,
	calendarAvailabilitySnapshots,
	calendarStatusSnapshots,
	specialDaySnapshots
} from './webSources.svelte';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import type { Group, Personnel } from '$features/personnel/contracts';
import type { CollectionSnapshots, SnapshotTarget } from '$lib/stores/core';
import {
	createFeatureLaneWorkspaceHydrator,
	snapshotDescriptor,
	type FeatureLaneHydrationOptions,
	type LaneSnapshotEntry
} from '$lib/utils/featureLaneWorkspaceHydration.svelte';
import type {
	AssignmentType,
	AvailabilityEntry,
	DailyAssignment,
	SpecialDay,
	StatusType
} from '$features/calendar/contracts';
import type { CalendarAssignmentsHydrationItems, CalendarWorkspaceHydration } from './calendar.types';

export interface CalendarHydrationStores {
	personnelStore: CollectionSnapshots<Personnel>;
	groupsStore: CollectionSnapshots<Group>;
	statusTypesStore: CollectionSnapshots<StatusType>;
	availabilityEntriesStore: CollectionSnapshots<AvailabilityEntry>;
	specialDaysStore: CollectionSnapshots<SpecialDay>;
	calendarAssignmentsStore: SnapshotTarget<CalendarAssignmentsHydrationItems, DailyAssignment> & {
		load(types: AssignmentType[], assignments: DailyAssignment[], orgId: string): void;
	};
	pinnedGroupsStore: SnapshotTarget<string[]> & { load(groupIds: string[], orgId: string): void };
}

export interface CalendarWorkspaceHydrator {
	hydrate(
		hydration?: CalendarWorkspaceHydration,
		stores?: CalendarHydrationStores,
		options?: FeatureLaneHydrationOptions
	): Promise<void>;
	restrict(stores?: CalendarHydrationStores): void;
	reset(): void;
}

const defaultCalendarHydrationStores: CalendarHydrationStores = {
	personnelStore: personnelRosterSnapshots,
	groupsStore: groupCatalogSnapshots,
	statusTypesStore: calendarStatusSnapshots,
	availabilityEntriesStore: calendarAvailabilitySnapshots,
	specialDaysStore: specialDaySnapshots,
	calendarAssignmentsStore: calendarAssignmentsSnapshots,
	pinnedGroupsStore: pinnedGroupsSnapshots
};

export function createCalendarWorkspaceHydrator(): CalendarWorkspaceHydrator {
	const hydrationTargets = createFeatureLaneWorkspaceHydrator({ logTag: 'calendar-hydration' });

	return {
		reset() {
			hydrationTargets.reset();
		},

		restrict(stores: CalendarHydrationStores = defaultCalendarHydrationStores) {
			hydrationTargets.reset();
			stores.personnelStore.load([], '');
			stores.groupsStore.load([], '');
			stores.statusTypesStore.load([], '');
			stores.availabilityEntriesStore.load([], '');
			stores.specialDaysStore.load([], '');
			stores.calendarAssignmentsStore.load([], [], '');
			stores.pinnedGroupsStore.load([], '');
		},

		async hydrate(
			hydration?: CalendarWorkspaceHydration,
			stores: CalendarHydrationStores = defaultCalendarHydrationStores,
			options?: FeatureLaneHydrationOptions
		): Promise<void> {
			if (!hydration) return;
			const { orgId, confirmedChangesByTab } = hydration;
			const lane = <V, T>(entry: LaneSnapshotEntry<V, T>) => snapshotDescriptor(entry, orgId, confirmedChangesByTab);
			const descriptors = [
				lane({ name: 'personnel', snapshot: hydration.personnel, target: stores.personnelStore }),
				lane({ name: 'groups', snapshot: hydration.groups, target: stores.groupsStore }),
				lane({ name: 'statusTypes', snapshot: hydration.statusTypes, target: stores.statusTypesStore }),
				lane({
					name: 'availabilityEntries',
					snapshot: hydration.availabilityEntries,
					target: stores.availabilityEntriesStore
				}),
				lane({ name: 'specialDays', snapshot: hydration.specialDays, target: stores.specialDaysStore }),
				lane({
					name: 'calendarAssignments',
					snapshot: hydration.calendarAssignments,
					target: stores.calendarAssignmentsStore
				}),
				lane({ name: 'pinnedGroups', snapshot: hydration.pinnedGroups, target: stores.pinnedGroupsStore })
			];

			await hydrationTargets.applyDescriptors(orgId, descriptors, options);
		}
	};
}

export const calendarWorkspaceHydrator = createCalendarWorkspaceHydrator();

export const [getCalendarWorkspaceReady, setCalendarWorkspaceReady] = createContext<() => boolean>();
