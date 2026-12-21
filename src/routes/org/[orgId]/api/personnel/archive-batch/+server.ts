import type { DeletionRequestSubmissionPort } from '$features/deletion-requests/index.server';
import { PERSONNEL_ARCHIVE_BATCH_LIMIT, type ArchivePersonnelBatchResult } from '$features/personnel/contracts';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { fail } from '$lib/errors';
import {
	createRequestDeletionRequestSubmission,
	handle,
	readJsonBody,
	type RouteConfig
} from '$lib/server/adapters/httpAdapter';
import { createRequestPersonnelArchiveBatchContext } from '$lib/server/adapters/personnelRequestContexts.server';
import { archivePersonnelBatch } from '$lib/server/adapters/personnelArchiveBatchDelivery';
import { validateUUID } from '$lib/server/validation';
import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';

interface ArchivePersonnelBatchRouteInput {
	ids: string[];
	userEmail: string;
}

export function _createPostConfig(
	submissions: DeletionRequestSubmissionPort
): RouteConfig<
	ArchivePersonnelBatchRouteInput,
	ArchivePersonnelBatchResult,
	ReturnType<typeof createRequestPersonnelArchiveBatchContext>
> {
	return {
		context: createRequestPersonnelArchiveBatchContext,
		mutation: true,
		policyAction: POLICY_ACTION_CATALOG.personnel.manageRecords,
		policyResource: { kind: 'unscoped' },
		parseInput: async (event: RequestEvent) => {
			const body = await readJsonBody(event);
			const ids = body.ids;
			if (!Array.isArray(ids)) fail(400, 'Missing ids');
			if (ids.length > PERSONNEL_ARCHIVE_BATCH_LIMIT)
				fail(400, `Archive at most ${PERSONNEL_ARCHIVE_BATCH_LIMIT} People at a time`);
			if (!ids.every((id): id is string => typeof id === 'string' && validateUUID(id))) {
				fail(400, 'Invalid resource ID');
			}

			return {
				ids,
				userEmail: event.locals.user?.email ?? 'unknown'
			};
		},
		fn: (ctx, input) => archivePersonnelBatch(ctx, input, submissions),
		formatOutput: (result) => json(result)
	};
}

export const POST: RequestHandler = (event) =>
	handle(_createPostConfig(createRequestDeletionRequestSubmission()))(event);
