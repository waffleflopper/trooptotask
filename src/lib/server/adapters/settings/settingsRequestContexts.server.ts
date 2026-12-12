import { createSupabaseTrainingCatalogPersistence } from '$features/training/index.server';
import { createSupabaseSignInRosterRankReferenceReader } from '$features/sign-in-rosters/index.server';
import { createOrganizationInvitationSetupStateLookup } from '$lib/server/adapters/organizationRequestContexts.server';
import { createRequestActorContext, type AdmittedOrganizationRequest } from '$lib/server/adapters/admission.server';
import {
	createRequestRankCatalogContext,
	createRequestPersonnelRosterContext,
	createRequestGroupContext
} from '$lib/server/adapters/personnelRequestContexts.server';
import { createRequestNotificationContext } from '$lib/server/adapters/notificationRequestContexts.server';
import { createRequestSensitiveActionContext } from '$lib/server/adapters/identityRequestContexts.server';
import {
	createRequestOrganizationAuditLogContext,
	createRequestUnitCountsContext
} from '$lib/server/adapters/organizationRequestContexts.server';
import { fetchLatestAuditEvent } from '$lib/audit/index.server';
import {
	createSupabaseOrganizationOverviewCountsPort,
	createSupabaseOrganizationSettingsReader
} from '$features/organization/index.server';
import type { loadMembersSettings } from '$features/organization/index.server';
import { fetchTrainingBriefingReport } from '$features/training/index.server';
import { createRequestTrainingBriefingContext } from '$lib/server/adapters/trainingRequestContexts.server';
import type { listScopeGroups } from '$features/personnel/index.server';
import type { SettingsNavCountsContext } from './settingsShell.server';
import type { loadArchivesSettings } from './settingsArchives.server';
import type { FeaturesSettingsPorts } from './settingsFeatures.server';
import type { SettingsOverviewPorts } from './settingsOverview.server';
import type { DangerSettingsPorts } from './settingsDanger.server';
import type { SettingsExportsPorts } from './settingsExports.server';
import type { PoliciesSettingsPorts } from './settingsPolicies.server';

export function createSettingsShellContext(request: AdmittedOrganizationRequest): SettingsNavCountsContext {
	return {
		...createRequestActorContext(request),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase)
	};
}

export function createSettingsArchivesContext(
	request: AdmittedOrganizationRequest
): Parameters<typeof loadArchivesSettings>[0] {
	return {
		...createRequestPersonnelRosterContext(request),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase)
	};
}

export function createSettingsMembersContext(request: AdmittedOrganizationRequest): Parameters<
	typeof loadMembersSettings
>[0] &
	Parameters<typeof listScopeGroups>[0] & {
		auth: AdmittedOrganizationRequest['auth'];
		audit: AdmittedOrganizationRequest['audit'];
	} {
	return {
		...createRequestGroupContext(request),
		disabledFeatures: request.disabledFeatures,
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		organizationInvitationSetupStateLookup: createOrganizationInvitationSetupStateLookup()
	};
}

export function createSettingsPoliciesContext(request: AdmittedOrganizationRequest): PoliciesSettingsPorts {
	return {
		...createRequestPersonnelRosterContext(request),
		disabledFeatures: request.disabledFeatures,
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		readTrainingBriefing: (input, asOf) =>
			fetchTrainingBriefingReport(createRequestTrainingBriefingContext(request), input, asOf)
	};
}

export function createSettingsDangerContext(request: AdmittedOrganizationRequest): DangerSettingsPorts {
	return {
		auth: request.auth,
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		...createRequestUnitCountsContext(request)
	};
}

export function createSettingsApprovalsContext(request: AdmittedOrganizationRequest) {
	return { auth: request.auth, audit: request.audit };
}

export function createSettingsSensitiveNotificationContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestNotificationContext(request),
		...createRequestSensitiveActionContext(request)
	};
}

export function createSettingsRanksContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestRankCatalogContext(request),
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		readSignInRosterRankReferences: createSupabaseSignInRosterRankReferenceReader(request.supabase, request.auth.orgId)
	};
}

export function createSettingsUnitSummaryContext(request: AdmittedOrganizationRequest): SettingsExportsPorts {
	return {
		auth: request.auth,
		disabledFeatures: request.disabledFeatures,
		...createRequestUnitCountsContext(request),
		readLatestAuditEvent: (action) => {
			const { auditStore, auditLabels } = createRequestOrganizationAuditLogContext(request);
			return fetchLatestAuditEvent(request.auth.orgId, auditStore, action, auditLabels);
		}
	};
}

export function createSettingsFeaturesContext(request: AdmittedOrganizationRequest): FeaturesSettingsPorts {
	return {
		auth: request.auth,
		disabledFeatures: request.disabledFeatures,
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		...createRequestUnitCountsContext(request)
	};
}

export function createSettingsOverviewContext(request: AdmittedOrganizationRequest): SettingsOverviewPorts {
	return {
		disabledFeatures: request.disabledFeatures,
		overviewCounts: createSupabaseOrganizationOverviewCountsPort(request.supabase, request.auth.orgId),
		...createRequestUnitCountsContext(request)
	};
}
