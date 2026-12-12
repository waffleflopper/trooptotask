import type { AdmittedOrganizationRequest } from './admission.server';
import { createSupabaseStatusTypeNamesReader } from '$features/calendar/index.server';
import {
	createSupabaseOrganizationInvitationDeliveryPort,
	createSupabaseOrganizationInvitationRateLimiter,
	createSupabaseOrganizationInvitationSetupStateLookupPort,
	createSupabaseOrganizationMemberEmailsReader,
	createSupabaseOrganizationMemberLabelsReader,
	createSupabaseOrganizationPolicyWritePort,
	createSupabaseOrganizationUnitCountsPort
} from '$features/organization/index.server';
import {
	createSupabasePersonnelNamesReader,
	createSupabasePersonnelRosterReader
} from '$features/personnel/index.server';
import { createSupabaseRatingSchemePersistence } from '$features/rating-scheme/index.server';
import { createSupabaseTrainingTypeNamesReader } from '$features/training/index.server';
import { createSupabaseOrganizationAuditStore } from '$lib/audit/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestOrganizationAuditLogContext(request: AdmittedOrganizationRequest) {
	const adminClient = getAdminClient();
	const orgId = request.auth.orgId;
	return {
		auth: request.auth,
		audit: request.audit,
		auditStore: createSupabaseOrganizationAuditStore(adminClient),
		roster: createSupabasePersonnelRosterReader(request.supabase, orgId, request.auth.scopeSet),
		memberLabels: createSupabaseOrganizationMemberLabelsReader(request.supabase, orgId),
		auditLabels: {
			personnelNames: createSupabasePersonnelNamesReader(adminClient, orgId),
			trainingTypeNames: createSupabaseTrainingTypeNamesReader(adminClient, orgId),
			statusTypeNames: createSupabaseStatusTypeNamesReader(adminClient, orgId),
			actorEmails: createSupabaseOrganizationMemberEmailsReader(adminClient, orgId)
		}
	};
}

export function createOrganizationInvitationPorts() {
	const adminClient = getAdminClient();
	return {
		invitationDelivery: createSupabaseOrganizationInvitationDeliveryPort(adminClient),
		invitationRateLimiter: createSupabaseOrganizationInvitationRateLimiter(adminClient)
	};
}

export function createRequestOrganizationPolicyContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		organizationPolicyWrite: createSupabaseOrganizationPolicyWritePort(request.supabase)
	};
}

export function createRequestUnitCountsContext(request: AdmittedOrganizationRequest) {
	const orgId = request.auth.orgId;
	let admin: ReturnType<typeof getAdminClient> | undefined;
	const client = () => (admin ??= getAdminClient());
	return {
		unitCounts: createSupabaseOrganizationUnitCountsPort(client, orgId, {
			countEntries: () => createSupabaseRatingSchemePersistence(client(), orgId).countEntries()
		})
	};
}

export function createOrganizationInvitationSetupStateLookup() {
	return createSupabaseOrganizationInvitationSetupStateLookupPort(getAdminClient);
}
