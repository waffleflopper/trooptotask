import {
	calendarStatusSnapshots,
	calendarAvailabilitySnapshots,
	calendarAssignmentsSnapshots,
	rangeCoversSpan
} from '$features/calendar';
import { trainingTypeSnapshots } from '$features/training';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import type { Group, Personnel } from '$features/personnel/contracts';
import type { CollectionSnapshots, SnapshotTarget } from '$lib/stores/core';
import {
	createFeatureLaneWorkspaceHydrator,
	snapshotDescriptor,
	type LaneSnapshotEntry
} from '$lib/utils/featureLaneWorkspaceHydration.svelte';
import type { TrainingType } from '$features/training/contracts';
import type {
	AssignmentType,
	AvailabilityEntry,
	CalendarDateRange,
	StatusType,
	DailyAssignment
} from '$features/calendar/contracts';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import { runEndsCovering } from './read-model/availabilityRuns';
import type { DashboardAssignmentsHydrationItems, DashboardWorkspaceHydration } from './contracts';

export interface DashboardHydrationStores {
	personnelStore: CollectionSnapshots<Personnel>;
	groupsStore: CollectionSnapshots<Group>;
	statusTypesStore: CollectionSnapshots<StatusType>;
	availabilityEntriesStore: CollectionSnapshots<AvailabilityEntry>;
	calendarAssignmentsStore: SnapshotTarget<DashboardAssignmentsHydrationItems, DailyAssignment> & {
		load(types: AssignmentType[], assignments: DailyAssignment[], orgId: string): void;
	};
	trainingTypesStore: CollectionSnapshots<TrainingType>;
	pinnedGroupsStore: SnapshotTarget<string[]> & { load(groupIds: string[], orgId: string): void };
}

export interface DashboardWorkspaceHydrator {
	hydrate(hydration?: DashboardWorkspaceHydration, stores?: DashboardHydrationStores): Promise<void>;
	reset(): void;
}

const defaultDashboardHydrationStores: DashboardHydrationStores = {
	personnelStore: personnelRosterSnapshots,
	groupsStore: groupCatalogSnapshots,
	statusTypesStore: calendarStatusSnapshots,
	availabilityEntriesStore: calendarAvailabilitySnapshots,
	calendarAssignmentsStore: calendarAssignmentsSnapshots,
	trainingTypesStore: trainingTypeSnapshots,
	pinnedGroupsStore: pinnedGroupsSnapshots
};

/**
 * The server follows each absence that runs past the window to its end, so the snapshot also owns those
 * People's entries through their return day.
 */
function availabilitySnapshotCovers(range: CalendarDateRange, snapshot: readonly AvailabilityEntry[]) {
	const inRange = rangeCoversSpan(range);
	const returns = new Map(
		[...runEndsCovering(snapshot, range.rangeEnd)].map(([personnelId, end]) => [
			personnelId,
			fromDayNumber(toDayNumber(end) + 1)
		])
	);
	return (entry: AvailabilityEntry) => {
		const back = returns.get(entry.personnelId);
		return inRange(entry) || (back !== undefined && entry.endDate >= range.rangeStart && entry.startDate <= back);
	};
}

export function createDashboardWorkspaceHydrator(): DashboardWorkspaceHydrator {
	const hydrationTargets = createFeatureLaneWorkspaceHydrator({ logTag: 'dashboard-hydration' });

	return {
		reset() {
			hydrationTargets.reset();
		},

		async hydrate(
			hydration?: DashboardWorkspaceHydration,
			stores: DashboardHydrationStores = defaultDashboardHydrationStores
		): Promise<void> {
			if (!hydration) return;
			const { orgId, confirmedChangesByTab } = hydration;
			const range = hydration.availabilityEntries.range;
			const lane = <V, T>(entry: LaneSnapshotEntry<V, T>) => snapshotDescriptor(entry, orgId, confirmedChangesByTab);
			const descriptors = [
				lane({ name: 'personnel', snapshot: hydration.personnel, target: stores.personnelStore }),
				lane({ name: 'groups', snapshot: hydration.groups, target: stores.groupsStore }),
				lane({ name: 'statusTypes', snapshot: hydration.statusTypes, target: stores.statusTypesStore }),
				snapshotDescriptor(
					{
						name: 'availabilityEntries',
						snapshot: hydration.availabilityEntries,
						target: stores.availabilityEntriesStore,
						overrideCoverage: (entries) => availabilitySnapshotCovers(range, entries)
					},
					orgId,
					confirmedChangesByTab
				),
				snapshotDescriptor(
					{
						name: 'calendarAssignments',
						snapshot: hydration.calendarAssignments,
						target: stores.calendarAssignmentsStore
					},
					orgId,
					confirmedChangesByTab
				),
				lane({ name: 'trainingTypes', snapshot: hydration.trainingTypes, target: stores.trainingTypesStore }),
				lane({ name: 'pinnedGroups', snapshot: hydration.pinnedGroups, target: stores.pinnedGroupsStore })
			];

			await hydrationTargets.applyDescriptors(orgId, descriptors);
		}
	};
}

export const dashboardWorkspaceHydrator = createDashboardWorkspaceHydrator();
