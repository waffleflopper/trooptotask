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

/**
 * The server follows each absence that runs past the window to its end, so the snapshot also owns those
 * People's entries through their return day.
 */
export function availabilitySnapshotCovers(range: CalendarDateRange, snapshot: readonly AvailabilityEntry[]) {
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
		range ? availabilitySnapshotCovers(range, entries) : () => true
	),
	calendarAssignments: calendarAssignmentsSnapshots,
	trainingTypes: trainingTypeSnapshots,
	pinnedGroups: pinnedGroupsSnapshots
};

export const [getDashboardWorkspace, setDashboardWorkspace] = createContext<LaneWorkspace<DashboardWorkspaceResult>>();
