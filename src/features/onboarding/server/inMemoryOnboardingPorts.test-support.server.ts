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
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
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

export function createInMemoryOnboardingCalendarMarkersPort(
	rawStore: FixtureRowStore,
	auth: OrganizationAccessGrant
): OnboardingCalendarMarkersPort {
	return {
		async listActivePersonnelIds(orgId) {
			const organizationWide = auth.scopeSet.kind === 'organization' || auth.role === 'owner' || auth.role === 'admin';
			if (
				orgId !== auth.orgId ||
				(!organizationWide && auth.scopeSet.kind === 'groups' && auth.scopeSet.groupIds.length === 0)
			) {
				return [];
			}
			const [onboardings, personnel] = await Promise.all([
				rawStore.findMany<{ personnel_id: string }>('personnel_onboardings', orgId, { status: 'in_progress' }),
				rawStore.findMany<{ id: string; group_id: string | null }>('personnel', orgId)
			]);
			const visibleIds = new Set(
				personnel
					.filter((person) =>
						organizationWide
							? true
							: person.group_id !== null &&
								auth.scopeSet.kind === 'groups' &&
								auth.scopeSet.groupIds.includes(person.group_id)
					)
					.map((person) => person.id)
			);
			return [...new Set(onboardings.map((row) => row.personnel_id).filter((id) => visibleIds.has(id)))].sort();
		}
	};
}
