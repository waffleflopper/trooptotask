import { ratingSchemeStore } from './stores/ratingScheme.svelte';
import {
	createFeatureLaneWorkspaceHydrator,
	snapshotDescriptor
} from '$lib/utils/featureLaneWorkspaceHydration.svelte';
import { collectionSnapshots, type CollectionSnapshots } from '$lib/stores/core';
import type { RatingSchemeEntry } from './rating-scheme.types';
import type { RatingSchemeWorkspaceHydration } from './contracts';

export interface RatingSchemeHydrationStores {
	ratingSchemeStore: CollectionSnapshots<RatingSchemeEntry>;
}

export interface RatingSchemeWorkspaceHydrator {
	hydrate(hydration?: RatingSchemeWorkspaceHydration, stores?: RatingSchemeHydrationStores): Promise<void>;
	restrict(orgId: string, stores?: RatingSchemeHydrationStores): void;
	reset(): void;
}

const defaultRatingSchemeHydrationStores: RatingSchemeHydrationStores = {
	ratingSchemeStore: collectionSnapshots(ratingSchemeStore)
};

export function createRatingSchemeWorkspaceHydrator(): RatingSchemeWorkspaceHydrator {
	const hydrationTargets = createFeatureLaneWorkspaceHydrator({ logTag: 'rating-scheme-hydration' });

	return {
		reset() {
			hydrationTargets.reset();
		},

		restrict(orgId: string, stores: RatingSchemeHydrationStores = defaultRatingSchemeHydrationStores) {
			hydrationTargets.reset();
			stores.ratingSchemeStore.load([], orgId);
		},

		async hydrate(
			hydration?: RatingSchemeWorkspaceHydration,
			stores: RatingSchemeHydrationStores = defaultRatingSchemeHydrationStores
		): Promise<void> {
			if (!hydration) return;
			const { orgId, confirmedChangesByTab } = hydration;
			const descriptor = snapshotDescriptor(
				{ name: 'ratingSchemeEntries', snapshot: hydration.ratingSchemeEntries, target: stores.ratingSchemeStore },
				orgId,
				confirmedChangesByTab
			);

			await hydrationTargets.applyDescriptors(orgId, [descriptor]);
		}
	};
}

export const ratingSchemeWorkspaceHydrator = createRatingSchemeWorkspaceHydrator();
