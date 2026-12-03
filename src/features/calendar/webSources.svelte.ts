import type { AssignmentType, AvailabilityEntry, StatusType, DailyAssignment } from './contracts';
import { availabilityStore } from './stores/availability.svelte';
import { dailyAssignmentsStore } from './stores/dailyAssignments.svelte';
import { specialDaysStore } from './stores/specialDays.svelte';
import { statusTypesStore } from './stores/statusTypes.svelte';
import type { CalendarAssignmentsHydrationItems } from './calendar.types';
import { rangeCoversDate, rangeCoversSpan } from './utils/calendarRange';
import { collectionSnapshots, storeSnapshotRead, type SnapshotRead, type SnapshotTarget } from '$lib/stores/core';

/** Live Calendar facts for another feature's screen model. */
export const calendarStatusSource = {
	get items(): StatusType[] {
		return statusTypesStore.items;
	},
	get loading() {
		return statusTypesStore.loading;
	}
};

export const calendarAvailabilitySource = {
	get items(): AvailabilityEntry[] {
		return availabilityStore.items;
	},
	get loading() {
		return availabilityStore.loading;
	}
};

export const calendarAssignmentsSource = {
	get types(): AssignmentType[] {
		return dailyAssignmentsStore.types;
	},
	get assignments(): DailyAssignment[] {
		return dailyAssignmentsStore.assignments;
	},
	get loading() {
		return dailyAssignmentsStore.loading;
	}
};

export const calendarStatusSnapshots = collectionSnapshots(statusTypesStore);

export const calendarAvailabilitySnapshots = collectionSnapshots(availabilityStore, rangeCoversSpan);

export const specialDaySnapshots = collectionSnapshots(specialDaysStore, rangeCoversDate);

export const calendarAssignmentsSnapshots = {
	get loadVersion() {
		return dailyAssignmentsStore.loadVersion;
	},
	get orgId() {
		return dailyAssignmentsStore.orgId;
	},
	load(types: AssignmentType[], assignments: DailyAssignment[], orgId: string) {
		dailyAssignmentsStore.load(types, assignments, orgId);
	},
	startLoading() {
		dailyAssignmentsStore.startLoading();
	},
	beginSnapshot(since?: number): SnapshotRead<CalendarAssignmentsHydrationItems, DailyAssignment> {
		return storeSnapshotRead<DailyAssignment, CalendarAssignmentsHydrationItems>(
			dailyAssignmentsStore,
			since,
			(assignments, { types }, orgId) => dailyAssignmentsStore.load(types, assignments, orgId),
			({ assignments }) => assignments,
			rangeCoversDate
		);
	}
} satisfies SnapshotTarget<CalendarAssignmentsHydrationItems, DailyAssignment> & {
	load(types: AssignmentType[], assignments: DailyAssignment[], orgId: string): void;
};
