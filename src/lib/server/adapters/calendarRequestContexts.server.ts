import type { AdmittedOrganizationRequest } from './admission.server';
import { createRequestNotificationDelivery } from './notificationRequestContexts.server';
import {
	createSupabaseCalendarAssignmentReader,
	createSupabaseCalendarAssignmentReplacementPort,
	createSupabaseCalendarAvailabilityGaps,
	createSupabaseCalendarAvailabilityPersistence,
	createSupabaseCalendarAvailabilityRemovalPort,
	createSupabaseCalendarCatalogPersistence,
	createSupabaseCalendarEventPersistence,
	createSupabaseCalendarProjectionReader,
	createSupabaseCalendarStaffingPersistence,
	createSupabaseCalendarTaskingListsPersistence,
	createSupabaseCalendarTaskingPersistence,
	createSupabaseCalendarTaskingWorkspaceReader,
	createSupabaseRosterSwapPersistence
} from '$features/calendar/index.server';
import { createSupabaseOnboardingCalendarMarkersPort } from '$features/onboarding/index.server';
import {
	createSupabaseOrganizationMemberLabelsReader,
	createSupabaseOrganizationSettingsReader
} from '$features/organization/index.server';
import {
	createSupabaseGroupPersistence,
	createSupabasePersonnelCalendarRosterPort,
	createSupabaseRankCatalogPersistence,
	createSupabaseSelfPinPersistence,
	loadOrganizationRankCatalog
} from '$features/personnel/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestAvailabilityContext(request: AdmittedOrganizationRequest) {
	const personnelCalendarRoster = createSupabasePersonnelCalendarRosterPort(getAdminClient);
	return {
		auth: request.auth,
		audit: request.audit,
		calendarAvailability: createSupabaseCalendarAvailabilityPersistence(request.supabase, {
			orgId: request.auth.orgId,
			scopeSet: request.auth.scopeSet,
			loadScopedPersonnelIds: () => personnelCalendarRoster.listAssigneeIds(request.auth)
		}),
		personnelCalendarRoster
	};
}

export function createRequestCalendarCatalogContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		calendarCatalogs: createSupabaseCalendarCatalogPersistence(request.supabase, request.auth.orgId)
	};
}

export function createRequestCalendarEventContext(request: AdmittedOrganizationRequest) {
	const orgId = request.auth.orgId;
	return {
		auth: request.auth,
		audit: request.audit,
		calendarEvents: createSupabaseCalendarEventPersistence(request.supabase, orgId),
		taskingWorkspace: createSupabaseCalendarTaskingWorkspaceReader(request.supabase, orgId),
		memberLabels: createSupabaseOrganizationMemberLabelsReader(request.supabase, orgId)
	};
}

export function createRequestCalendarTaskingContext(request: AdmittedOrganizationRequest) {
	const orgId = request.auth.orgId;
	return {
		auth: request.auth,
		audit: request.audit,
		calendarTaskings: createSupabaseCalendarTaskingPersistence(request.supabase, orgId),
		taskingLists: createSupabaseCalendarTaskingListsPersistence(request.supabase, orgId),
		calendarEvents: createSupabaseCalendarEventPersistence(request.supabase, orgId),
		taskingWorkspace: createSupabaseCalendarTaskingWorkspaceReader(request.supabase, orgId),
		groups: createSupabaseGroupPersistence(request.supabase, orgId, request.auth.scopeSet),
		memberLabels: createSupabaseOrganizationMemberLabelsReader(request.supabase, orgId),
		calendarStaffing: createSupabaseCalendarStaffingPersistence(request.supabase, orgId),
		calendarAvailabilityGaps: createSupabaseCalendarAvailabilityGaps(request.supabase, orgId),
		personnelCalendarRoster: createSupabasePersonnelCalendarRosterPort(getAdminClient)
	};
}

export function createRequestDailyAssignmentContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestCalendarCatalogContext(request),
		calendarAssignments: createSupabaseCalendarAssignmentReader(request.supabase, request.auth.orgId),
		personnelCalendarRoster: createSupabasePersonnelCalendarRosterPort(getAdminClient),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		calendarAssignmentReplacement: createSupabaseCalendarAssignmentReplacementPort(request.supabase, {
			admin: getAdminClient,
			actorId: request.auth.userId
		})
	};
}

export function createRequestRosterSettingsContext(request: AdmittedOrganizationRequest) {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		...createRequestAvailabilityContext(request),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		calendarCatalogs: createSupabaseCalendarCatalogPersistence(request.supabase, request.auth.orgId, {
			admin: getAdminClient,
			actorId: request.auth.userId
		}),
		calendarAssignments: createSupabaseCalendarAssignmentReader(request.supabase, request.auth.orgId),
		loadRankCatalog: () =>
			loadOrganizationRankCatalog({ auth: request.auth, rankCatalog }, { authorization: 'calendar-view' })
	};
}

export function createRequestRosterPlannerContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestRosterSettingsContext(request),
		calendarRosterSwaps: createSupabaseRosterSwapPersistence(request.supabase, request.auth.orgId),
		calendarAssignmentReplacement: createSupabaseCalendarAssignmentReplacementPort(request.supabase, {
			admin: getAdminClient,
			actorId: request.auth.userId
		})
	};
}

export function createRequestAvailabilityRemovalContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		personnelCalendarRoster: createSupabasePersonnelCalendarRosterPort(getAdminClient),
		availabilityRemoval: createSupabaseCalendarAvailabilityRemovalPort(request.supabase, request.auth.orgId)
	};
}

export function createRequestCalendarCatalogDeletionContext(request: AdmittedOrganizationRequest) {
	return { ...createRequestCalendarCatalogContext(request), notifications: createRequestNotificationDelivery() };
}

export function createRequestCalendarRangeContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestAvailabilityContext(request),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		selfPins: createSupabaseSelfPinPersistence(request.supabase, request.auth.orgId, request.auth.userId),
		calendarCatalogs: createSupabaseCalendarCatalogPersistence(request.supabase, request.auth.orgId),
		calendarAssignments: createSupabaseCalendarAssignmentReader(request.supabase, request.auth.orgId),
		calendarProjection: createSupabaseCalendarProjectionReader(request.supabase, request.auth.orgId),
		taskingWorkspace: createSupabaseCalendarTaskingWorkspaceReader(request.supabase, request.auth.orgId),
		disabledFeatures: request.disabledFeatures
	};
}

export function createRequestCalendarWorkspaceContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestCalendarRangeContext(request),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		onboardingCalendarMarkers: createSupabaseOnboardingCalendarMarkersPort(request.supabase),
		disabledFeatures: request.disabledFeatures
	};
}

export function createRequestCalendarReportContext(request: AdmittedOrganizationRequest) {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		...createRequestCalendarCatalogContext(request),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		personnelCalendarRoster: createSupabasePersonnelCalendarRosterPort(getAdminClient),
		loadRankCatalog: () =>
			loadOrganizationRankCatalog({ auth: request.auth, rankCatalog }, { authorization: 'calendar-view' })
	};
}
