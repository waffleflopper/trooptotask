import { onboardingStore } from './stores/onboarding.svelte';
import { onboardingTemplateStore } from './stores/onboardingTemplate.svelte';
import type { PersonnelOnboarding } from '$features/onboarding/onboarding.types';
import { onboardingTrainingTypes } from './stores/onboardingTrainingTypes.svelte';
import type { TrainingTypeLabel } from '$features/training/contracts';
import { groupCatalogSnapshots, personnelRosterSnapshots } from '$features/personnel';
import type { Group, Personnel } from '$features/personnel/contracts';
import {
	createFeatureLaneWorkspaceHydrator,
	snapshotDescriptor,
	type FeatureLaneHydrationOptions,
	type LaneSnapshotEntry
} from '$lib/utils/featureLaneWorkspaceHydration.svelte';
import { collectionSnapshots, type CollectionSnapshots, type SnapshotTarget } from '$lib/stores/core';
import type { OnboardingTemplatesSnapshot, OnboardingWorkspaceHydration } from './contracts';

export interface OnboardingHydrationStores {
	personnelStore: CollectionSnapshots<Personnel>;
	groupsStore: CollectionSnapshots<Group>;
	trainingTypesStore: CollectionSnapshots<TrainingTypeLabel>;
	onboardingTemplateStore: SnapshotTarget<OnboardingTemplatesSnapshot>;
	onboardingStore: CollectionSnapshots<PersonnelOnboarding>;
}

export interface OnboardingWorkspaceHydrator {
	hydrate(
		hydration?: OnboardingWorkspaceHydration,
		stores?: OnboardingHydrationStores,
		options?: FeatureLaneHydrationOptions
	): Promise<void>;
	reset(): void;
}

const defaultOnboardingHydrationStores: OnboardingHydrationStores = {
	personnelStore: personnelRosterSnapshots,
	groupsStore: groupCatalogSnapshots,
	trainingTypesStore: collectionSnapshots(onboardingTrainingTypes),
	onboardingTemplateStore: {
		get orgId() {
			return onboardingTemplateStore.orgId;
		},
		get loadVersion() {
			return onboardingTemplateStore.hydrationVersion;
		},
		beginSnapshot: () => ({
			apply: ({ templates, steps }, orgId) => onboardingTemplateStore.load(templates, steps, orgId),
			close() {}
		})
	},
	onboardingStore: collectionSnapshots(onboardingStore)
};

export function createOnboardingWorkspaceHydrator(): OnboardingWorkspaceHydrator {
	const hydrationTargets = createFeatureLaneWorkspaceHydrator({ logTag: 'onboarding-hydration' });

	return {
		reset() {
			hydrationTargets.reset();
		},

		async hydrate(
			hydration?: OnboardingWorkspaceHydration,
			stores: OnboardingHydrationStores = defaultOnboardingHydrationStores,
			options?: FeatureLaneHydrationOptions
		): Promise<void> {
			if (!hydration) return;
			const { orgId, confirmedChangesByTab } = hydration;
			const lane = <V, T>(entry: LaneSnapshotEntry<V, T>) => snapshotDescriptor(entry, orgId, confirmedChangesByTab);
			const descriptors = [
				lane({ name: 'personnel', snapshot: hydration.personnel, target: stores.personnelStore }),
				lane({ name: 'groups', snapshot: hydration.groups, target: stores.groupsStore }),
				lane({ name: 'trainingTypes', snapshot: hydration.trainingTypes, target: stores.trainingTypesStore }),
				lane({
					name: 'onboardingTemplates',
					snapshot: hydration.onboardingTemplates,
					target: stores.onboardingTemplateStore
				}),
				lane({ name: 'onboardings', snapshot: hydration.onboardings, target: stores.onboardingStore })
			];

			await hydrationTargets.applyDescriptors(orgId, descriptors, options);
		}
	};
}

export const onboardingWorkspaceHydrator = createOnboardingWorkspaceHydrator();
