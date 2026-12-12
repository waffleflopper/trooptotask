import type { AdmittedOrganizationRequest } from './admission.server';
import {
	createSupabaseNotificationDelivery,
	createSupabaseNotificationStore
} from '$features/notifications/index.server';
import { createSupabaseOrganizationAdministratorRecipients } from '$features/organization/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestNotificationDelivery() {
	return createSupabaseNotificationDelivery({
		getAdminClient,
		resolveAdministratorRecipients: createSupabaseOrganizationAdministratorRecipients(getAdminClient)
	});
}

export function createRequestNotificationSelfContext(request: AdmittedOrganizationRequest) {
	return { auth: request.auth, audit: request.audit, store: createSupabaseNotificationStore(request.supabase) };
}

export function createRequestNotificationContext(request: AdmittedOrganizationRequest) {
	return { auth: request.auth, audit: request.audit, notifications: createRequestNotificationDelivery() };
}
