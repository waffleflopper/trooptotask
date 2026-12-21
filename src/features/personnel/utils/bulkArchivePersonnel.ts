import type { ArchivePersonnelBatchResult } from '../contracts';
import { PEOPLE_PER_REQUEST, requestInBatches } from './requestInBatches';

/** One Undo token for each request that archived someone. */
export type BulkArchiveResult = Omit<ArchivePersonnelBatchResult, 'undo'> & { undo?: string[] };

const UNCONFIRMED = 'Archive result could not be confirmed';

/**
 * Archives in requests small enough to go through. People in a request that failed after earlier ones
 * were archived come back as errors, so the caller reports them instead of losing the archives that did save.
 */
export async function bulkArchivePersonnel(orgId: string, ids: string[]): Promise<BulkArchiveResult> {
	const { answers, interrupted } = await requestInBatches(
		ids,
		PEOPLE_PER_REQUEST,
		(batch) => archiveBatch(orgId, batch),
		UNCONFIRMED
	);
	const undo = answers.flatMap((answer) => (answer.undo === undefined ? [] : [answer.undo]));
	return {
		archivedIds: answers.flatMap((answer) => answer.archivedIds),
		approvalRequestedIds: answers.flatMap((answer) => answer.approvalRequestedIds),
		errors: [
			...answers.flatMap((answer) => answer.errors),
			...(interrupted?.notDoneIds.map((id) => ({ id, message: interrupted.message })) ?? [])
		],
		...(undo.length > 0 ? { undo } : {})
	};
}

async function archiveBatch(orgId: string, ids: string[]): Promise<ArchivePersonnelBatchResult> {
	const response = await fetch(`/org/${orgId}/api/personnel/archive-batch`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ids })
	});

	if (!response.ok) throw new Error(UNCONFIRMED);

	const result: unknown = await response.json();
	if (!result || typeof result !== 'object') throw new Error(UNCONFIRMED);
	const { archivedIds, approvalRequestedIds, errors, undo } = result as Partial<ArchivePersonnelBatchResult>;
	if (
		!Array.isArray(archivedIds) ||
		!archivedIds.every((id) => typeof id === 'string') ||
		!Array.isArray(approvalRequestedIds) ||
		!approvalRequestedIds.every((id) => typeof id === 'string') ||
		!Array.isArray(errors) ||
		!errors.every((error) => error && typeof error.id === 'string' && typeof error.message === 'string')
	)
		throw new Error(UNCONFIRMED);
	const reportedIds = [...archivedIds, ...approvalRequestedIds, ...errors.map((error) => error.id)];
	const selectedIds = new Set(ids);
	if (
		reportedIds.length !== ids.length ||
		new Set(reportedIds).size !== ids.length ||
		reportedIds.some((id) => !selectedIds.has(id))
	) {
		throw new Error(UNCONFIRMED);
	}
	return { archivedIds, approvalRequestedIds, errors, ...(typeof undo === 'string' ? { undo } : {}) };
}
