import type { TrainingType } from './training.types';
import { trainingTypesStore } from './stores/trainingTypes.svelte';
import { DEFAULT_TRAINING_READINESS_GOAL_PERCENT } from '$features/organization/contracts';
import type { TrainingWorkspaceReadiness } from './contracts';
import { collectionSnapshots, type SnapshotRead } from '$lib/stores/core';

let readiness = $state<TrainingWorkspaceReadiness & { orgId: string }>({
	orgId: '',
	readinessGoalPercent: DEFAULT_TRAINING_READINESS_GOAL_PERCENT,
	readinessAsOf: ''
});

export const trainingReadinessSource = {
	forOrganization(orgId: string): TrainingWorkspaceReadiness {
		return readiness.orgId === orgId
			? readiness
			: { readinessGoalPercent: DEFAULT_TRAINING_READINESS_GOAL_PERCENT, readinessAsOf: '' };
	}
};

export const trainingReadinessSnapshots = {
	get orgId() {
		return readiness.orgId;
	},
	load(value: TrainingWorkspaceReadiness, orgId: string) {
		readiness = { ...value, orgId };
	},
	beginSnapshot(): SnapshotRead<TrainingWorkspaceReadiness> {
		return { apply: (value, orgId) => trainingReadinessSnapshots.load(value, orgId), close() {} };
	},
	clear() {
		readiness = { orgId: '', readinessGoalPercent: DEFAULT_TRAINING_READINESS_GOAL_PERCENT, readinessAsOf: '' };
	}
};

/** Read-only catalog facts used by other feature screens. */
export const trainingTypeSource = {
	get items(): TrainingType[] {
		return trainingTypesStore.items;
	},
	get loading() {
		return trainingTypesStore.loading;
	}
};

export const trainingTypeSnapshots = collectionSnapshots(trainingTypesStore);
