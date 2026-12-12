import type { AdmittedOrganizationRequest } from './admission.server';
import { createRequestCalendarRangeContext } from './calendarRequestContexts.server';
import { createRequestPersonnelRosterContext } from './personnelRequestContexts.server';
import {
	createSupabaseCalendarProjectionReader,
	createSupabaseCalendarTaskingAttentionReader
} from '$features/calendar/index.server';
import {
	createSupabaseCriticalTaskCompletionPersistence,
	createSupabaseCriticalTaskLibraryPersistence,
	createSupabaseCriticalTasksReadModelAdapter
} from '$features/critical-tasks/index.server';
import {
	createSupabaseDeletionRequestStore,
	readPendingDeletionRequestSummary
} from '$features/deletion-requests/index.server';
import {
	createSupabaseOnboardingCatalogPersistence,
	createSupabaseOnboardingWorkflowPersistence
} from '$features/onboarding/index.server';
import { createSupabaseOrganizationSettingsReader } from '$features/organization/index.server';
import {
	createSupabaseGroupPersistence,
	createSupabasePersonnelAwardAcknowledgementPort,
	createSupabasePersonnelCriticalTasksRosterPort,
	createSupabasePersonnelRatingSchemeRosterPort,
	createSupabasePersonnelRosterReader,
	createSupabasePersonnelTrainingRosterPort,
	createSupabaseRankCatalogPersistence
} from '$features/personnel/index.server';
import { createSupabaseRatingSchemeDuePort } from '$features/rating-scheme/index.server';
import {
	createSupabaseTrainingCatalogPersistence,
	createSupabaseTrainingCompletionPersistence
} from '$features/training/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestDashboardTaskingContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		taskingAttention: createSupabaseCalendarTaskingAttentionReader(request.supabase, request.auth.orgId),
		calendarProjection: createSupabaseCalendarProjectionReader(request.supabase, request.auth.orgId),
		disabledFeatures: request.disabledFeatures
	};
}

export function createRequestAdminAttentionContext(request: AdmittedOrganizationRequest) {
	const { auth, audit } = request;
	return {
		auth,
		audit,
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		readPendingApprovals: () =>
			readPendingDeletionRequestSummary({ auth, audit, store: createSupabaseDeletionRequestStore(request.supabase) })
	};
}

export function createRequestDashboardWorkspaceContext(request: AdmittedOrganizationRequest) {
	return {
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		...createRequestCalendarRangeContext(request),
		...createRequestPersonnelRosterContext(request),
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		onboardingCatalog: createSupabaseOnboardingCatalogPersistence(request.supabase, request.auth.orgId),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		ratingSchemeDue: createSupabaseRatingSchemeDuePort(
			request.supabase,
			createSupabasePersonnelRatingSchemeRosterPort(request.supabase, getAdminClient)
		),
		personnelAwardAcknowledgement: createSupabasePersonnelAwardAcknowledgementPort(request.supabase),
		disabledFeatures: request.disabledFeatures
	};
}

export function createRequestDashboardSummaryContext(request: AdmittedOrganizationRequest) {
	return {
		trainingCompletions: createSupabaseTrainingCompletionPersistence(request.supabase, request.auth.orgId),
		auth: request.auth,
		audit: request.audit,
		rankCatalog: createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		criticalTasksReadModel: createSupabaseCriticalTasksReadModelAdapter(request.supabase),
		criticalTaskLibrary: createSupabaseCriticalTaskLibraryPersistence(request.supabase, request.auth.orgId),
		criticalTaskCompletions: createSupabaseCriticalTaskCompletionPersistence(request.supabase, request.auth.orgId),
		personnelCriticalTasksRoster: createSupabasePersonnelCriticalTasksRosterPort(getAdminClient),
		personnelTrainingRoster: createSupabasePersonnelTrainingRosterPort(getAdminClient),
		roster: createSupabasePersonnelRosterReader(request.supabase, request.auth.orgId, request.auth.scopeSet),
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		disabledFeatures: request.disabledFeatures
	};
}
