import { createContext } from 'svelte';
import { onboardingStore } from './stores/onboarding.svelte';
import { onboardingTemplateSnapshots } from './stores/onboardingTemplate.svelte';
import { onboardingTrainingTypes } from './stores/onboardingTrainingTypes.svelte';
import { groupCatalogSnapshots, personnelRosterSnapshots } from '$features/personnel';
import { collectionSnapshots } from '$lib/stores/core';
import type { Lane, LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { OnboardingWorkspaceHydration, OnboardingWorkspaceResult } from './contracts';

export const onboardingWorkspaceLane: Lane<OnboardingWorkspaceHydration> = {
	personnel: personnelRosterSnapshots,
	groups: groupCatalogSnapshots,
	trainingTypes: collectionSnapshots(onboardingTrainingTypes),
	onboardingTemplates: onboardingTemplateSnapshots,
	// A packet change still in flight when the pages close answers a workspace that is gone.
	onboardings: Object.assign(collectionSnapshots(onboardingStore), {
		leave: () => onboardingStore.invalidatePendingRequests()
	})
};

export const [getOnboardingWorkspace, setOnboardingWorkspace] =
	createContext<LaneWorkspace<OnboardingWorkspaceResult>>();
