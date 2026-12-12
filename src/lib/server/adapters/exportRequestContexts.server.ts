import type { AdmittedOrganizationRequest } from './admission.server';
import {
	createRequestNotificationDelivery,
	createRequestNotificationSelfContext
} from './notificationRequestContexts.server';
import { createSupabaseCalendarExportReader } from '$features/calendar/index.server';
import { createSupabaseCriticalTasksExportReader } from '$features/critical-tasks/index.server';
import { createSupabaseDashboardExportReader } from '$features/dashboard/index.server';
import {
	createSupabaseDataExportLifecycleWriter,
	createSupabaseDataExportReader
} from '$features/data-export/index.server';
import { listFeedbackExportRows } from '$features/feedback/index.server';
import { createSupabaseIdentityExportReader } from '$features/identity/index.server';
import { createSupabaseOnboardingExportReader } from '$features/onboarding/index.server';
import { createSupabaseOrganizationRawExportReader } from '$features/organization/index.server';
import {
	createSupabasePersonnelExportReader,
	createSupabasePersonnelOrganizationExportPort
} from '$features/personnel/index.server';
import { createSupabaseRatingSchemeExportReader } from '$features/rating-scheme/index.server';
import { createSupabaseSignInRosterExportReader } from '$features/sign-in-rosters/index.server';
import { createSupabaseTrainingExportReader } from '$features/training/index.server';
import { createSupabaseAuditExportReader } from '$lib/audit/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestOrganizationExportContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		disabledFeatures: request.disabledFeatures,
		audit: request.audit,
		exportLifecycle: createSupabaseDataExportLifecycleWriter(request.supabase, request.auth.orgId),
		notifications: createRequestNotificationDelivery(),
		archiveReaders: {
			calendar: createSupabaseCalendarExportReader(request.supabase, request.auth.orgId),
			training: createSupabaseTrainingExportReader(request.supabase, request.auth.orgId),
			onboarding: createSupabaseOnboardingExportReader(request.supabase, request.auth.orgId),
			personnel: createSupabasePersonnelExportReader(request.supabase, request.auth.orgId),
			identity: createSupabaseIdentityExportReader(request.supabase, request.auth.orgId),
			criticalTasks: createSupabaseCriticalTasksExportReader(request.supabase, request.auth.orgId),
			dashboard: createSupabaseDashboardExportReader(request.supabase, request.auth.orgId),
			ratingScheme: createSupabaseRatingSchemeExportReader(request.supabase, request.auth.orgId),
			dataExport: createSupabaseDataExportReader(request.supabase, request.auth.orgId),
			audit: createSupabaseAuditExportReader(request.supabase, request.auth.orgId)
		},
		organizationRawExport: createSupabaseOrganizationRawExportReader(request.supabase),
		signInRosterExport: createSupabaseSignInRosterExportReader(request.supabase, request.auth.orgId),
		personnelOrganizationExport: createSupabasePersonnelOrganizationExportPort(getAdminClient),
		notificationSelf: createRequestNotificationSelfContext(request),
		feedbackExport: { listRows: (orgId: string) => listFeedbackExportRows(request.supabase, orgId) }
	};
}
