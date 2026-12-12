import type { AdmittedOrganizationRequest } from './admission.server';
import { createRequestNotificationDelivery } from './notificationRequestContexts.server';
import { createRequestPersonnelLifecycleContext } from './personnelRequestContexts.server';
import type { DeletionRequestResourceType } from '$features/deletion-requests/contracts';
import type { ApprovedDeletionEffects } from '$features/deletion-requests/index.server';
import {
	approvePersonnelArchiveRequest,
	createSupabasePersonnelArtifactWritePort,
	createSupabasePersonnelGovernanceDeletionPort,
	createSupabasePersonnelRatingSchemeRosterPort,
	createSupabasePersonnelRecordPersistence,
	createSupabasePersonnelTrainingRosterPort,
	type describeCounselingDeletionRequest,
	type describePersonnelArchiveRequest
} from '$features/personnel/index.server';
import {
	createSupabaseApprovedRatingSchemeDeletionPort,
	createSupabaseRatingSchemePersistence,
	type describeRatingSchemeEntryDeletionRequest
} from '$features/rating-scheme/index.server';
import {
	createSupabaseApprovedTrainingDeletionPort,
	createSupabaseTrainingCatalogPersistence,
	createSupabaseTrainingCompletionPersistence,
	type describeTrainingRecordDeletionRequest,
	type describeTrainingTypeDeletionRequest
} from '$features/training/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestDeletionReviewContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestPersonnelLifecycleContext(request),
		disabledFeatures: request.disabledFeatures,
		notifications: createRequestNotificationDelivery()
	};
}

export function createApprovedDeletionEffects(
	ctx: ReturnType<typeof createRequestDeletionReviewContext>,
	requirePending: (
		orgId: string,
		requestId: string,
		resourceType: DeletionRequestResourceType,
		resourceId: string
	) => Promise<void>
): ApprovedDeletionEffects {
	const training = createSupabaseApprovedTrainingDeletionPort(getAdminClient);
	const rating = createSupabaseApprovedRatingSchemeDeletionPort(getAdminClient);
	const counseling = createSupabasePersonnelGovernanceDeletionPort(getAdminClient, requirePending);
	return {
		approvePersonnelArchive: (requestId, id, reviewedAt) =>
			approvePersonnelArchiveRequest(ctx, requestId, id, reviewedAt),
		approveTrainingType: (requestId, id, reviewedAt) =>
			training.approveTrainingTypeDeletion(ctx, requestId, id, reviewedAt),
		approveTrainingRecord: (requestId, id, reviewedAt) =>
			training.approveTrainingRecordDeletion(ctx, requestId, id, reviewedAt),
		approveRatingEntry: (requestId, id, reviewedAt) =>
			rating.approveRatingSchemeEntryDeletion(ctx, requestId, id, reviewedAt),
		approveCounseling: (requestId, id, reviewedAt) =>
			counseling.deleteApprovedCounselingRecord(ctx.auth, requestId, id, reviewedAt)
	};
}

export function createRequestDeletionRequestSubmissionContext(request: AdmittedOrganizationRequest) {
	const owners = {
		auth: request.auth,
		audit: request.audit,
		personnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		personnelArtifactWrites: createSupabasePersonnelArtifactWritePort(request.supabase, getAdminClient),
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		trainingCompletions: createSupabaseTrainingCompletionPersistence(request.supabase, request.auth.orgId),
		personnelTrainingRoster: createSupabasePersonnelTrainingRosterPort(getAdminClient),
		ratingScheme: createSupabaseRatingSchemePersistence(request.supabase, request.auth.orgId),
		personnelRatingSchemeRoster: createSupabasePersonnelRatingSchemeRosterPort(request.supabase, getAdminClient)
	} satisfies Parameters<typeof describePersonnelArchiveRequest>[0] &
		Parameters<typeof describeTrainingRecordDeletionRequest>[0] &
		Parameters<typeof describeRatingSchemeEntryDeletionRequest>[0] &
		Parameters<typeof describeTrainingTypeDeletionRequest>[0] &
		Parameters<typeof describeCounselingDeletionRequest>[0];
	return { ...owners, notifications: createRequestNotificationDelivery() };
}
