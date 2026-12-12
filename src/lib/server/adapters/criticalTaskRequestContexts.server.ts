import type { AdmittedOrganizationRequest } from './admission.server';
import type { CriticalTasksSettingsWritePort } from '$features/critical-tasks/contracts';
import {
	createSupabaseCriticalTaskCompletionPersistence,
	createSupabaseCriticalTaskLibraryPersistence,
	createSupabaseCriticalTasksReadModelAdapter,
	createSupabaseCriticalTasksSettingsWritePort,
	type createIctTask,
	type createPersonnelIctCompletion,
	type fetchCriticalTasksBootstrap,
	type fetchCriticalTasksPersonnelHistory,
	type fetchCriticalTasksReportsPageModel,
	type importIctCompletionsBatch,
	type importIctTasksBatch,
	type updateIctTask
} from '$features/critical-tasks/index.server';
import { createSupabaseOrganizationSettingsReader } from '$features/organization/index.server';
import {
	createSupabaseGroupPersistence,
	createSupabasePersonnelCriticalTasksRosterPort,
	createSupabaseRankCatalogPersistence,
	createSupabaseSelfPinPersistence
} from '$features/personnel/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestCriticalTaskLibraryContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof createIctTask>[0] &
	Parameters<typeof updateIctTask>[0] &
	Parameters<typeof importIctTasksBatch>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		criticalTaskLibrary: createSupabaseCriticalTaskLibraryPersistence(request.supabase, request.auth.orgId)
	};
}

export function createRequestIctCompletionContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof createPersonnelIctCompletion>[0] & Parameters<typeof importIctCompletionsBatch>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		criticalTaskLibrary: createSupabaseCriticalTaskLibraryPersistence(request.supabase, request.auth.orgId),
		criticalTaskCompletions: createSupabaseCriticalTaskCompletionPersistence(request.supabase, request.auth.orgId),
		personnelCriticalTasksRoster: createSupabasePersonnelCriticalTasksRosterPort(getAdminClient)
	};
}

export function createRequestCriticalTasksReadContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof fetchCriticalTasksBootstrap>[0] & Parameters<typeof fetchCriticalTasksReportsPageModel>[0] {
	return {
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		selfPins: createSupabaseSelfPinPersistence(request.supabase, request.auth.orgId, request.auth.userId),
		auth: request.auth,
		rankCatalog: createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		criticalTaskLibrary: createSupabaseCriticalTaskLibraryPersistence(request.supabase, request.auth.orgId),
		criticalTaskCompletions: createSupabaseCriticalTaskCompletionPersistence(request.supabase, request.auth.orgId),
		personnelCriticalTasksRoster: createSupabasePersonnelCriticalTasksRosterPort(getAdminClient),
		criticalTasksReadModel: createSupabaseCriticalTasksReadModelAdapter(request.supabase)
	};
}

export function createRequestCriticalTasksHistoryContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof fetchCriticalTasksPersonnelHistory>[0] {
	return {
		auth: request.auth,
		criticalTaskLibrary: createSupabaseCriticalTaskLibraryPersistence(request.supabase, request.auth.orgId),
		criticalTaskCompletions: createSupabaseCriticalTaskCompletionPersistence(request.supabase, request.auth.orgId),
		personnelCriticalTasksRoster: createSupabasePersonnelCriticalTasksRosterPort(getAdminClient)
	};
}

export function createRequestCriticalTasksSettingsContext(request: AdmittedOrganizationRequest): {
	auth: AdmittedOrganizationRequest['auth'];
	audit: AdmittedOrganizationRequest['audit'];
	criticalTasksSettingsWrite?: CriticalTasksSettingsWritePort;
} {
	return {
		auth: request.auth,
		audit: request.audit,
		criticalTasksSettingsWrite: createSupabaseCriticalTasksSettingsWritePort(request.supabase)
	};
}
