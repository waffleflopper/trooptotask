import { createContext } from 'svelte';
import { personnelTrainingsStore } from './stores/personnelTrainings.svelte';
import { trainingRankCatalogSnapshots } from './stores/rankCatalog.svelte';
import { trainingViewsStore } from './stores/trainingViews.svelte';
import { groupCatalogSnapshots, personnelRosterSnapshots, pinnedGroupsSnapshots } from '$features/personnel';
import { collectionSnapshots } from '$lib/stores/core';
import type { Lane, LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { TrainingWorkspaceHydration, TrainingWorkspaceResult } from './contracts';
import { trainingReadinessSnapshots, trainingTypeSnapshots } from './webSources.svelte';

export const trainingWorkspaceLane: Lane<TrainingWorkspaceHydration> = {
	personnel: personnelRosterSnapshots,
	groups: groupCatalogSnapshots,
	trainingTypes: trainingTypeSnapshots,
	trainingViews: collectionSnapshots(trainingViewsStore),
	personnelTrainings: collectionSnapshots(personnelTrainingsStore),
	pinnedGroups: pinnedGroupsSnapshots,
	rankCatalog: trainingRankCatalogSnapshots,
	readiness: trainingReadinessSnapshots
};

export const [getTrainingWorkspace, setTrainingWorkspace] = createContext<LaneWorkspace<TrainingWorkspaceResult>>();
