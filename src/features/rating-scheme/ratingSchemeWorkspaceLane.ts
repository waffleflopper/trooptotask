import { createContext } from 'svelte';
import { ratingSchemeStore } from './stores/ratingScheme.svelte';
import { collectionSnapshots } from '$lib/stores/core';
import type { Lane, LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { RatingSchemeWorkspaceHydration, RatingSchemeWorkspaceResult } from './contracts';

export const ratingSchemeWorkspaceLane: Lane<RatingSchemeWorkspaceHydration> = {
	ratingSchemeEntries: collectionSnapshots(ratingSchemeStore)
};

export const [getRatingSchemeWorkspace, setRatingSchemeWorkspace] =
	createContext<LaneWorkspace<RatingSchemeWorkspaceResult>>();
