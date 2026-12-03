import { createContext } from 'svelte';
import {
	calendarAssignmentsSnapshots,
	calendarAvailabilitySnapshots,
	calendarStatusSnapshots,
	specialDaySnapshots
} from './webSources.svelte';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import type { Lane, LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { CalendarWorkspaceHydration, CalendarWorkspaceResult } from './calendar.types';
import type { CalendarRangeCoordinator } from './contexts/CalendarRangeCoordinator.svelte';

export const calendarWorkspaceLane: Lane<CalendarWorkspaceHydration> = {
	personnel: personnelRosterSnapshots,
	groups: groupCatalogSnapshots,
	statusTypes: calendarStatusSnapshots,
	availabilityEntries: calendarAvailabilitySnapshots,
	specialDays: specialDaySnapshots,
	calendarAssignments: calendarAssignmentsSnapshots,
	pinnedGroups: pinnedGroupsSnapshots
};

export const [getCalendarWorkspace, setCalendarWorkspace] = createContext<LaneWorkspace<CalendarWorkspaceResult>>();

/** The date ranges past the months the Calendar Lane workspace carries; one per workspace. */
export const [getCalendarRangeCoordinator, setCalendarRangeCoordinator] = createContext<CalendarRangeCoordinator>();
