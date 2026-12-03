import { createContext } from 'svelte';
import { ictTasksStore } from './stores/ictTasks.svelte';
import { personnelIctCompletionsStore } from './stores/personnelIctCompletions.svelte';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import { collectionSnapshots } from '$lib/stores/core';
import type { Lane, LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { CriticalTasksWorkspaceHydration, CriticalTasksWorkspaceResult } from './contracts';

export const criticalTasksWorkspaceLane: Lane<CriticalTasksWorkspaceHydration> = {
	personnel: personnelRosterSnapshots,
	groups: groupCatalogSnapshots,
	pinnedGroups: pinnedGroupsSnapshots,
	ictTasks: collectionSnapshots(ictTasksStore),
	personnelIctCompletions: collectionSnapshots(personnelIctCompletionsStore)
};

export const [getCriticalTasksWorkspace, setCriticalTasksWorkspace] =
	createContext<LaneWorkspace<CriticalTasksWorkspaceResult>>();
