import type { DeletionRequest, PendingDeletionRequestSummary } from './contracts';
import type { FileCleanup } from '$features/organization/contracts';

export interface PendingDeletionTarget {
	resourceType: string;
	resourceId: string;
}

export interface DeletionRequestStore {
	findPendingById(orgId: string, requestId: string, target?: PendingDeletionTarget): Promise<DeletionRequest | null>;
	listRequests(orgId: string, filter: { status?: string; requestedBy?: string }): Promise<DeletionRequest[]>;
	readPendingSummary(orgId: string, requestedBy?: string): Promise<PendingDeletionRequestSummary>;
	denyPendingRequest(
		orgId: string,
		requestId: string,
		target: PendingDeletionTarget,
		denialReason: string | null
	): Promise<boolean>;
	listExportRows(orgId: string): Promise<Record<string, unknown>[]>;
}

export type DeletionRequestSubmission = { outcome: 'created'; request: DeletionRequest } | { outcome: 'duplicate' };

export interface DeletionRequestSubmissionPort {
	submitPending(
		orgId: string,
		input: {
			requestedBy: string;
			requesterEmail: string;
			resourceType: string;
			resourceId: string;
			description: string;
			resourceUrl: string | null;
		}
	): Promise<DeletionRequestSubmission>;
}

export interface ApprovedDeletionEffects {
	approvePersonnelArchive(requestId: string, personnelId: string, reviewedAt: string): Promise<void>;
	approveTrainingType(requestId: string, typeId: string, reviewedAt: string): Promise<void>;
	approveTrainingRecord(requestId: string, recordId: string, reviewedAt: string): Promise<void>;
	approveRatingEntry(requestId: string, entryId: string, reviewedAt: string): Promise<void>;
	approveCounseling(requestId: string, recordId: string, reviewedAt: string): Promise<{ fileCleanup: FileCleanup }>;
}
