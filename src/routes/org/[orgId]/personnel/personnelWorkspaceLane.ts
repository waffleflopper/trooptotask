import { calendarStatusSnapshots } from '$features/calendar';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import type { PersonnelWorkspaceHydration } from '$features/personnel/contracts';
import type { Lane } from '$lib/utils/laneWorkspace.svelte';

export const personnelWorkspaceLane: Lane<PersonnelWorkspaceHydration> = {
	personnel: personnelRosterSnapshots,
	groups: groupCatalogSnapshots,
	statusTypes: calendarStatusSnapshots,
	pinnedGroups: pinnedGroupsSnapshots
};
