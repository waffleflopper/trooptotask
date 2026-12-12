import type { AdmittedOrganizationRequest } from './admission.server';
import {
	createSupabaseAccountSetupLinkIssuancePorts,
	createSupabaseSensitiveActionAuthorizer
} from '$features/identity/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createAccountSetupLinkIssuancePorts() {
	return createSupabaseAccountSetupLinkIssuancePorts(getAdminClient());
}

export function createRequestSensitiveActionContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		sensitiveActionAuthorizer: createSupabaseSensitiveActionAuthorizer({
			supabase: request.supabase,
			authenticatedUserId: request.auth.userId,
			session: request.session
		})
	};
}
