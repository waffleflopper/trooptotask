import type { AdmittedOrganizationRequest } from './admission.server';
import {
	createSupabaseOnboardingCatalogPersistence,
	createSupabaseOnboardingInactiveStepRemovalPort,
	createSupabaseOnboardingLifecycleTransitionPort,
	createSupabaseOnboardingNoteAppendPort,
	createSupabaseOnboardingPacketCreationPort,
	createSupabaseOnboardingReconciliationPort,
	createSupabaseOnboardingWorkflowPersistence,
	type addNote,
	type advanceStage,
	type cancelOnboarding,
	type createOnboardingTemplateStep,
	type fetchOnboardingStartOptions,
	type fetchOnboardingTemplateActivity,
	type fetchOnboardingWorkspace,
	type removeInactiveStep,
	type resyncOnboarding,
	type startOnboardingBatch
} from '$features/onboarding/index.server';
import { createSupabaseOrganizationSettingsReader } from '$features/organization/index.server';
import {
	createSupabaseGroupPersistence,
	createSupabasePersonnelOnboardingRosterPort,
	createSupabaseRankCatalogPersistence,
	loadOrganizationRankCatalog
} from '$features/personnel/index.server';
import {
	createSupabaseTrainingCatalogPersistence,
	createSupabaseTrainingOnboardingReferencesPort
} from '$features/training/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestOnboardingTemplateStepContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		onboardingCatalog: createSupabaseOnboardingCatalogPersistence(request.supabase, request.auth.orgId),
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		trainingOnboardingReferences: createSupabaseTrainingOnboardingReferencesPort(getAdminClient)
	} satisfies Parameters<typeof createOnboardingTemplateStep>[0] & {
		trainingCatalog: ReturnType<typeof createSupabaseTrainingCatalogPersistence>;
	};
}

export function createRequestOnboardingTemplateActivityContext(request: AdmittedOrganizationRequest) {
	return {
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId)
	} satisfies Parameters<typeof fetchOnboardingTemplateActivity>[0];
}

export function createRequestOnboardingStartContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof startOnboardingBatch>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		disabledFeatures: request.disabledFeatures,
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		personnelOnboardingRoster: createSupabasePersonnelOnboardingRosterPort(getAdminClient),
		trainingOnboardingReferences: createSupabaseTrainingOnboardingReferencesPort(getAdminClient),
		onboardingCatalog: createSupabaseOnboardingCatalogPersistence(request.supabase, request.auth.orgId),
		onboardingPacketCreation: createSupabaseOnboardingPacketCreationPort(request.supabase)
	};
}

export function createRequestOnboardingLifecycleContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof cancelOnboarding>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		personnelOnboardingRoster: createSupabasePersonnelOnboardingRosterPort(getAdminClient),
		onboardingLifecycleTransition: createSupabaseOnboardingLifecycleTransitionPort(request.supabase)
	};
}

export function createRequestOnboardingReconciliationContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof resyncOnboarding>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		disabledFeatures: request.disabledFeatures,
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		personnelOnboardingRoster: createSupabasePersonnelOnboardingRosterPort(getAdminClient),
		onboardingReconciliation: createSupabaseOnboardingReconciliationPort(request.supabase)
	};
}

export function createRequestOnboardingStepProgressContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof advanceStage>[0] & Parameters<typeof addNote>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		disabledFeatures: request.disabledFeatures,
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		personnelOnboardingRoster: createSupabasePersonnelOnboardingRosterPort(getAdminClient),
		onboardingNoteAppend: createSupabaseOnboardingNoteAppendPort(request.supabase)
	};
}

export function createRequestOnboardingInactiveStepContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof removeInactiveStep>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		personnelOnboardingRoster: createSupabasePersonnelOnboardingRosterPort(getAdminClient),
		onboardingInactiveStepRemoval: createSupabaseOnboardingInactiveStepRemovalPort(request.supabase)
	};
}

export function createRequestOnboardingStartOptionsContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof fetchOnboardingStartOptions>[0] {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		auth: request.auth,
		audit: request.audit,
		onboardingCatalog: createSupabaseOnboardingCatalogPersistence(request.supabase, request.auth.orgId),
		loadRankCatalog: () => loadOrganizationRankCatalog({ auth: request.auth, audit: request.audit, rankCatalog })
	};
}

export function createRequestOnboardingWorkspaceContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof fetchOnboardingWorkspace>[0] {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		onboardingCatalog: createSupabaseOnboardingCatalogPersistence(request.supabase, request.auth.orgId),
		loadRankCatalog: () =>
			loadOrganizationRankCatalog({
				auth: request.auth,
				audit: request.audit,
				rankCatalog: rankCatalog
			}),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		auth: request.auth,
		audit: request.audit,
		disabledFeatures: request.disabledFeatures,
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		personnelOnboardingRoster: createSupabasePersonnelOnboardingRosterPort(getAdminClient),
		trainingOnboardingReferences: createSupabaseTrainingOnboardingReferencesPort(getAdminClient)
	};
}
