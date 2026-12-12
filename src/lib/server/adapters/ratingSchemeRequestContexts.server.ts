import type { AdmittedOrganizationRequest } from './admission.server';
import { createRequestNotificationDelivery } from './notificationRequestContexts.server';
import { createSupabasePersonnelRatingSchemeRosterPort } from '$features/personnel/index.server';
import {
	createSupabaseRatingSchemePersistence,
	type createRatingSchemeEntry,
	type loadRatingSchemeWorkspace,
	type removeRatingSchemeEntry
} from '$features/rating-scheme/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestRatingSchemeWriteContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof createRatingSchemeEntry>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		ratingScheme: createSupabaseRatingSchemePersistence(request.supabase, request.auth.orgId),
		personnelRatingSchemeRoster: createSupabasePersonnelRatingSchemeRosterPort(request.supabase, getAdminClient)
	};
}

export function createRequestRatingSchemeDeletionContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof removeRatingSchemeEntry>[0] {
	const notifications = createRequestNotificationDelivery();
	return {
		...createRequestRatingSchemeWriteContext(request),
		notifyRatingSchemeEntryDeleted: () =>
			notifications.notifyAdmins(request.auth.orgId, request.auth.userId, {
				type: 'config_type_deleted',
				title: 'Rating Scheme Entry Deleted',
				message: 'A rating scheme entry was deleted.'
			})
	};
}

export function createRequestRatingSchemeWorkspaceContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof loadRatingSchemeWorkspace>[0] {
	return {
		auth: request.auth,
		audit: request.audit,
		ratingScheme: createSupabaseRatingSchemePersistence(request.supabase, request.auth.orgId),
		personnelRatingSchemeRoster: createSupabasePersonnelRatingSchemeRosterPort(request.supabase, getAdminClient)
	};
}
