import type {
	OnboardingCalendarMarkersPort,
	OnboardingCatalogPersistence,
	OnboardingInactiveStepRemovalPort,
	OnboardingLifecycleTransitionPort,
	OnboardingNoteAppendPort,
	OnboardingPacketCreationPort,
	OnboardingReconciliationPort,
	OnboardingWorkflowPersistence
} from '../contracts';
import type { FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';

export type OnboardingTestOptions = {
	onboardingCatalogFactory?: (store: FixtureRowStore, orgId: string) => OnboardingCatalogPersistence;
	onboardingWorkflowFactory?: (store: FixtureRowStore, orgId: string) => OnboardingWorkflowPersistence;
};

export function createTestOnboardingPersistence(
	store: FixtureRowStore,
	orgId: string,
	options?: OnboardingTestOptions
) {
	async function unavailable(): Promise<never> {
		throw new Error('Bind the owned Onboarding persistence provider in this test context');
	}
	return {
		onboardingCatalog:
			options?.onboardingCatalogFactory?.(store, orgId) ??
			({
				listTemplates: unavailable,
				listSteps: unavailable,
				findTemplate: unavailable,
				findTemplateByName: unavailable,
				findStep: unavailable,
				findStepByTemplateAndName: unavailable,
				hasAnyTemplate: unavailable,
				createTemplate: unavailable,
				updateTemplate: unavailable,
				duplicateTemplate: unavailable,
				deleteTemplate: unavailable,
				setDefaultTemplate: unavailable,
				createStep: unavailable,
				updateStep: unavailable,
				reorderSteps: unavailable,
				deleteStep: unavailable
			} satisfies OnboardingCatalogPersistence),
		onboardingWorkflow:
			options?.onboardingWorkflowFactory?.(store, orgId) ??
			({
				listPackets: unavailable,
				listCompletionsSince: unavailable,
				listSavedActivePackets: unavailable,
				listActivePacketPersonnelIds: unavailable,
				findPacketReference: unavailable,
				findStepReference: unavailable,
				findLatestPacketForPersonnel: unavailable,
				saveCheckboxCompletion: unavailable,
				savePaperworkProgress: unavailable,
				countActivePacketsByTemplate: unavailable
			} satisfies OnboardingWorkflowPersistence)
	};
}

export function unavailableOnboardingPacketCreation(): OnboardingPacketCreationPort {
	return {
		async create() {
			throw new Error('Bind the owned Onboarding packet creation provider');
		}
	};
}

export function unavailableOnboardingInactiveStepRemoval(): OnboardingInactiveStepRemovalPort {
	return {
		async remove() {
			throw new Error('Bind the owned Onboarding inactive step removal provider');
		}
	};
}

export function unavailableOnboardingLifecycleTransition(): OnboardingLifecycleTransitionPort {
	return {
		async transition() {
			throw new Error('Bind the owned Onboarding lifecycle transition provider');
		}
	};
}

export function unavailableOnboardingNoteAppend(): OnboardingNoteAppendPort {
	return {
		async append() {
			throw new Error('Bind the owned Onboarding note append provider');
		}
	};
}

export function unavailableOnboardingReconciliation(): OnboardingReconciliationPort {
	return {
		async reconcile() {
			throw new Error('Bind the owned Onboarding reconciliation provider');
		}
	};
}

// The second argument stays so `testContext.test-support.ts` can keep passing the grant; Postgres applies scope.
export function createInMemoryOnboardingCalendarMarkersPort(
	rawStore: FixtureRowStore,
	_auth?: unknown
): OnboardingCalendarMarkersPort {
	return {
		async listActivePersonnelIds(orgId) {
			const onboardings = await rawStore.findMany<{ personnel_id: string }>('personnel_onboardings', orgId, {
				status: 'in_progress'
			});
			return [...new Set(onboardings.map((row) => row.personnel_id))].sort();
		}
	};
}
