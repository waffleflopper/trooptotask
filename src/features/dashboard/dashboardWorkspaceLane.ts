import { createContext } from 'svelte';
import {
	calendarStatusSnapshots,
	calendarAvailabilitySnapshots,
	calendarAssignmentsSnapshots,
	rangeCoversSpan
} from '$features/calendar';
import { trainingTypeSnapshots } from '$features/training';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import { overrideCoverage, type Lane, type LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { AvailabilityEntry, CalendarDateRange } from '$features/calendar/contracts';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import { runEndsCovering } from './read-model/availabilityRuns';
import type { DashboardWorkspaceHydration, DashboardWorkspaceResult } from './contracts';

export function coversRangeThroughReturnDays(range: CalendarDateRange, snapshot: readonly AvailabilityEntry[]) {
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

export const dashboardWorkspaceLane: Lane<DashboardWorkspaceHydration> = {
	personnel: personnelRosterSnapshots,
	groups: groupCatalogSnapshots,
	statusTypes: calendarStatusSnapshots,
	availabilityEntries: overrideCoverage(calendarAvailabilitySnapshots, (entries, range) =>
		range ? coversRangeThroughReturnDays(range, entries) : () => true
	),
	calendarAssignments: calendarAssignmentsSnapshots,
	trainingTypes: trainingTypeSnapshots,
	pinnedGroups: pinnedGroupsSnapshots
};

export const [getDashboardWorkspace, setDashboardWorkspace] = createContext<LaneWorkspace<DashboardWorkspaceResult>>();
