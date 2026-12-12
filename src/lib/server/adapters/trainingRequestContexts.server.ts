import type { AdmittedOrganizationRequest } from './admission.server';
import { createRequestNotificationDelivery } from './notificationRequestContexts.server';
import { createSupabaseOrganizationSettingsReader } from '$features/organization/index.server';
import {
	createSupabaseGroupPersistence,
	createSupabasePersonnelTrainingRosterPort,
	createSupabaseRankCatalogPersistence,
	createSupabaseSelfPinPersistence,
	loadOrganizationRankCatalog
} from '$features/personnel/index.server';
import {
	createSupabaseTrainingCatalogPersistence,
	createSupabaseTrainingCertificateStore,
	createSupabaseTrainingCompletionPersistence,
	type correctTrainingCompletion,
	type createTrainingRecord,
	type deleteTrainingRecord,
	type deleteTrainingType,
	type fetchTrainingBriefingReport,
	type fetchTrainingWorkspaceData,
	type importTrainingRecords,
	type listPersonTrainingRecords,
	type openTrainingCertificate,
	type recordTrainingCompletion,
	type updateTrainingRecord
} from '$features/training/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestTrainingCatalogContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId)
	};
}

export function createRequestTrainingRosterContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof createTrainingRecord>[0] &
	Parameters<typeof listPersonTrainingRecords>[0] &
	Parameters<typeof updateTrainingRecord>[0] &
	Parameters<typeof deleteTrainingRecord>[0] &
	Parameters<typeof importTrainingRecords>[0] &
	Parameters<typeof fetchTrainingWorkspaceData>[0] {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		selfPins: createSupabaseSelfPinPersistence(request.supabase, request.auth.orgId, request.auth.userId),
		...createRequestTrainingCatalogContext(request),
		loadRankCatalog: () =>
			loadOrganizationRankCatalog({ auth: request.auth, rankCatalog: rankCatalog }, { authorization: 'training-view' }),
		trainingCompletions: createSupabaseTrainingCompletionPersistence(request.supabase, request.auth.orgId),
		personnelTrainingRoster: createSupabasePersonnelTrainingRosterPort(getAdminClient)
	};
}

export function createRequestTrainingCompletionContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof recordTrainingCompletion>[0] &
	Parameters<typeof correctTrainingCompletion>[0] &
	Parameters<typeof openTrainingCertificate>[0] {
	return {
		...createRequestTrainingCatalogContext(request),
		trainingCompletions: createSupabaseTrainingCompletionPersistence(request.supabase, request.auth.orgId),
		personnelTrainingRoster: createSupabasePersonnelTrainingRosterPort(getAdminClient),
		trainingCertificates: createSupabaseTrainingCertificateStore(request.supabase, getAdminClient, request.auth)
	};
}

export function createRequestTrainingBriefingContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof fetchTrainingBriefingReport>[0] {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		...createRequestTrainingCatalogContext(request),
		loadRankCatalog: () =>
			loadOrganizationRankCatalog(
				{ auth: request.auth, rankCatalog: rankCatalog },
				{ authorization: 'training-records' }
			),
		trainingCompletions: createSupabaseTrainingCompletionPersistence(request.supabase, request.auth.orgId),
		personnelTrainingRoster: createSupabasePersonnelTrainingRosterPort(getAdminClient),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase)
	};
}

export function createRequestTrainingTypeDeletionContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof deleteTrainingType>[0] {
	const notifications = createRequestNotificationDelivery();
	return {
		...createRequestTrainingCatalogContext(request),
		notifyTrainingTypeDeleted: () =>
			notifications.notifyAdmins(request.auth.orgId, request.auth.userId, {
				type: 'config_type_deleted',
				title: 'Training Type Deleted',
				message: 'A training type was deleted.'
			})
	};
}
