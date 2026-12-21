import { buildRequestError, rejectedRequestMessage } from '$lib/stores/core';
import type { ComposerEntry } from '../rosterComposer';
import { PEOPLE_PER_REQUEST, requestInBatches, type BatchInterruption } from '../utils/requestInBatches';
import { followUpDraftSpec, leaderNoteDraftSpec } from './personnelArtifactDraftSpecs';

export async function saveRosterEntry(
	fetchFn: typeof fetch,
	target: { orgId: string; personId: string },
	entry: ComposerEntry
): Promise<void> {
	const [spec, request] =
		entry.kind === 'follow-up'
			? ([followUpDraftSpec, followUpDraftSpec.encode({ ...entry, dueDate: entry.dueDate ?? '' })] as const)
			: ([leaderNoteDraftSpec, leaderNoteDraftSpec.encode({ text: entry.text })] as const);
	const url = spec.endpoint(target);
	try {
		const response = await fetchFn(url, { method: 'POST', headers: request.headers, body: request.body });
		if (!response.ok) throw await buildRequestError(response, 'POST', url);
	} catch (caught) {
		throw new Error(rejectedRequestMessage(caught, spec.errorFallback), { cause: caught });
	}
}

export interface RosterEntryBatchResult {
	writtenIds: string[];
	unavailableIds: string[];
	/** Set when a later request failed: the first requests were saved, these People got no entry. */
	interrupted?: BatchInterruption;
}

const BATCH_UNCONFIRMED = 'The entries may have been saved. Check a Log before trying again.';

/** Saves one entry for every Person, in requests small enough to go through. */
export async function saveRosterEntryBatch(
	fetchFn: typeof fetch,
	orgId: string,
	personnelIds: string[],
	entry: ComposerEntry
): Promise<RosterEntryBatchResult> {
	const { answers, interrupted } = await requestInBatches(
		personnelIds,
		PEOPLE_PER_REQUEST,
		(batch) => saveEntryBatch(fetchFn, orgId, batch, entry),
		BATCH_UNCONFIRMED
	);
	return {
		writtenIds: answers.flatMap((answer) => answer.writtenIds),
		unavailableIds: answers.flatMap((answer) => answer.unavailableIds),
		...(interrupted && { interrupted })
	};
}

async function saveEntryBatch(
	fetchFn: typeof fetch,
	orgId: string,
	personnelIds: string[],
	entry: ComposerEntry
): Promise<RosterEntryBatchResult> {
	const [path, body, fallback] =
		entry.kind === 'follow-up'
			? ([
					'follow-ups',
					{ personnelIds, title: entry.title, notes: entry.notes, dueDate: entry.dueDate },
					followUpDraftSpec.errorFallback
				] as const)
			: (['leader-notes', { personnelIds, text: entry.text }, leaderNoteDraftSpec.errorFallback] as const);
	const url = `/org/${orgId}/api/personnel/${path}/batch`;
	let response: Response;
	try {
		response = await fetchFn(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (!response.ok) throw await buildRequestError(response, 'POST', url);
	} catch (caught) {
		throw new Error(rejectedRequestMessage(caught, fallback), { cause: caught });
	}
	const result: unknown = await response.json().catch(() => null);
	const { writtenIds, unavailableIds } = (result ?? {}) as Partial<RosterEntryBatchResult>;
	const requested = new Set(personnelIds);
	const isIdList = (ids: unknown): ids is string[] =>
		Array.isArray(ids) && ids.every((id) => typeof id === 'string' && requested.has(id));
	if (!isIdList(writtenIds) || !isIdList(unavailableIds)) throw new Error(BATCH_UNCONFIRMED);
	return { writtenIds, unavailableIds };
}
