import { z } from 'zod';
import type { Database, SupabaseClient } from '$lib/server/database';
import { selectAllSupabaseRows } from '$lib/server/supabasePagination.server';
import {
	ARCHIVE_RESOURCE_TYPE,
	DELETION_REQUEST_STATUSES,
	type DeletionRequest,
	type PendingApprovalGroup,
	type PendingApprovalKind
} from './contracts';
import type { DeletionRequestStore, DeletionRequestSubmissionPort } from './contracts.server';
import { TABLE } from './deletionRequestSupport.server';

type DeletionRequestRow = Database['public']['Tables']['deletion_requests']['Row'];

function toDeletionRequest(row: DeletionRequestRow): DeletionRequest {
	const status = DELETION_REQUEST_STATUSES.find((known) => known === row.status);
	if (!status) throw new Error(`Deletion request ${row.id} has an unknown status`);
	return { ...row, status };
}

export function createSupabaseDeletionRequestStore(supabase: SupabaseClient): DeletionRequestStore {
	return {
		async findPendingById(orgId, requestId, target) {
			let query = supabase
				.from(TABLE)
				.select('*')
				.eq('organization_id', orgId)
				.eq('id', requestId)
				.eq('status', 'pending');
			if (target) query = query.eq('resource_type', target.resourceType).eq('resource_id', target.resourceId);
			const { data, error } = await query.maybeSingle();
			if (error) throw new Error(error.message);
			return data ? toDeletionRequest(data) : null;
		},
		async listRequests(orgId, filter) {
			const result = await selectAllSupabaseRows<DeletionRequestRow>(async (from, to) => {
				let query = supabase.from(TABLE).select('*').eq('organization_id', orgId);
				if (filter.status) query = query.eq('status', filter.status);
				if (filter.requestedBy) query = query.eq('requested_by', filter.requestedBy);
				return query.order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to);
			});
			if (result.error) throw new Error((result.error as { message: string }).message);
			return (result.data ?? []).map(toDeletionRequest);
		},
		async readPendingSummary(orgId, requestedBy) {
			async function readKind(kind: PendingApprovalKind): Promise<PendingApprovalGroup[]> {
				let query = supabase
					.from(TABLE)
					.select('created_at', { count: 'exact' })
					.eq('organization_id', orgId)
					.eq('status', 'pending');
				query =
					kind === 'archive'
						? query.eq('resource_type', ARCHIVE_RESOURCE_TYPE)
						: query.neq('resource_type', ARCHIVE_RESOURCE_TYPE);
				if (requestedBy) query = query.eq('requested_by', requestedBy);
				const { data, count, error } = await query.order('created_at', { ascending: true }).limit(1);
				if (error) throw new Error(error.message);
				if (count === null) throw new Error('Deletion request summary count was not returned');
				const oldest = data?.[0]?.created_at;
				return count > 0 && oldest ? [{ kind, count, oldestCreatedAt: oldest }] : [];
			}
			return (await Promise.all([readKind('archive'), readKind('deletion')])).flat();
		},
		async denyPendingRequest(orgId, requestId, target, denialReason) {
			const { data, error } = await supabase.rpc('deny_deletion_request', {
				p_organization_id: orgId,
				p_request_id: requestId,
				p_resource_type: target.resourceType,
				p_resource_id: target.resourceId,
				p_denial_reason: denialReason ?? undefined
			});
			if (error) throw new Error(error.message);
			if (typeof data !== 'boolean') throw new Error('Deletion request review was not acknowledged');
			return data;
		},
		async listExportRows(orgId) {
			const result = await selectAllSupabaseRows<Record<string, unknown>>(async (from, to) =>
				supabase.from(TABLE).select('*').eq('organization_id', orgId).order('id', { ascending: true }).range(from, to)
			);
			if (result.error) throw new Error((result.error as { message: string }).message);
			return result.data ?? [];
		}
	};
}

const submissionSchema = z.union([
	z.object({ outcome: z.literal('duplicate') }),
	z.object({
		outcome: z.literal('created'),
		request: z.object({
			id: z.string().min(1),
			organization_id: z.string(),
			requested_by: z.string(),
			requested_by_email: z.string().nullable(),
			resource_type: z.string(),
			resource_id: z.string(),
			resource_description: z.string().nullable(),
			resource_url: z.string().nullable(),
			status: z.literal('pending'),
			reviewed_by: z.string().nullable(),
			reviewed_at: z.string().nullable(),
			denial_reason: z.string().nullable(),
			created_at: z.string()
		})
	})
]);

function sameUuid(saved: string, sent: string): boolean {
	return saved.toLowerCase() === sent.toLowerCase();
}

export function createSupabaseDeletionRequestSubmission(
	getClient: () => SupabaseClient
): DeletionRequestSubmissionPort {
	return {
		async submitPending(orgId, input) {
			const { data, error } = await getClient().rpc('submit_deletion_request', {
				p_organization_id: orgId,
				p_requested_by: input.requestedBy,
				p_requester_email: input.requesterEmail,
				p_resource_type: input.resourceType,
				p_resource_id: input.resourceId,
				p_description: input.description,
				p_resource_url: input.resourceUrl
			});
			if (error) throw new Error(error.message);
			const submission = submissionSchema.safeParse(data);
			if (submission.success && submission.data.outcome === 'duplicate') return { outcome: 'duplicate' };
			const request = submission.success && submission.data.outcome === 'created' ? submission.data.request : null;
			if (
				!request ||
				!sameUuid(request.organization_id, orgId) ||
				!sameUuid(request.requested_by, input.requestedBy) ||
				request.resource_type !== input.resourceType ||
				!sameUuid(request.resource_id, input.resourceId)
			) {
				throw new Error('Deletion request submission was not acknowledged');
			}
			return { outcome: 'created', request };
		}
	};
}
