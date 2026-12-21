import { invalidate } from '$app/navigation';
import { buildRequestError, rejectedRequestMessage, settleOnlyWithinOrganizationLifetime } from '$lib/stores/core';
import { toastStore, type ToastAction } from '$lib/stores/toast.svelte';

export const ARCHIVE_UNDO_MS = 10_000;

export interface ArchiveUndone {
	restoredIds: string[];
	changedIds: string[];
	withdrawnRequestIds: string[];
	reviewedRequestIds: string[];
	/** Set when a later token failed: the earlier ones were undone, the rest were not. */
	unfinished?: string;
}

const UNCONFIRMED = 'Undo could not be confirmed';

export async function undoArchive(orgId: string, token: string): Promise<ArchiveUndone> {
	let response: Response;
	try {
		response = await fetch(`/org/${orgId}/api/personnel/archive-batch/undo`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ token })
		});
	} catch {
		throw new Error(UNCONFIRMED);
	}
	if (!response.ok) {
		const failure = await buildRequestError(response, 'POST', 'personnel/archive-batch/undo');
		throw new Error(rejectedRequestMessage(failure, UNCONFIRMED));
	}
	const result: unknown = await response.json().catch(() => null);
	const { restoredIds, changedIds, withdrawnRequestIds, reviewedRequestIds } = (result ?? {}) as Partial<ArchiveUndone>;
	const ids = (list: unknown): list is string[] => Array.isArray(list) && list.every((id) => typeof id === 'string');
	if (!ids(restoredIds) || !ids(changedIds) || !ids(withdrawnRequestIds) || !ids(reviewedRequestIds))
		throw new Error(UNCONFIRMED);
	return { restoredIds, changedIds, withdrawnRequestIds, reviewedRequestIds };
}

/** Undoes each token in turn. A failure after the first token keeps what was already undone. */
export async function undoArchives(orgId: string, tokens: readonly string[]): Promise<ArchiveUndone> {
	const merged: ArchiveUndone = { restoredIds: [], changedIds: [], withdrawnRequestIds: [], reviewedRequestIds: [] };
	for (const [index, token] of tokens.entries()) {
		try {
			const done = await undoArchive(orgId, token);
			merged.restoredIds.push(...done.restoredIds);
			merged.changedIds.push(...done.changedIds);
			merged.withdrawnRequestIds.push(...done.withdrawnRequestIds);
			merged.reviewedRequestIds.push(...done.reviewedRequestIds);
		} catch (caught) {
			if (index === 0) throw caught;
			merged.unfinished = caught instanceof Error ? caught.message : UNCONFIRMED;
			break;
		}
	}
	return merged;
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const requests = (n: number) => `${n} archival ${n === 1 ? 'request' : 'requests'}`;

export function describeArchiveUndo(done: ArchiveUndone): { message: string; description?: string; undone: boolean } {
	const parts = [
		done.restoredIds.length > 0 && `${people(done.restoredIds.length)} restored`,
		done.withdrawnRequestIds.length > 0 && `${requests(done.withdrawnRequestIds.length)} withdrawn`
	].filter((part): part is string => part !== false);
	const left = [
		done.changedIds.length > 0 && `${people(done.changedIds.length)} changed since and stay as they are`,
		done.reviewedRequestIds.length > 0 && `${requests(done.reviewedRequestIds.length)} already reviewed`,
		done.unfinished && `The rest were not restored: ${done.unfinished}`
	].filter((part): part is string => part !== false);
	return {
		message: parts.length ? parts.join(' · ') : 'Nothing was undone',
		...(left.length ? { description: left.join(' · ') } : {}),
		undone: parts.length > 0
	};
}

export function archiveUndoAction(
	orgId: string,
	token: string | readonly string[],
	isCurrent: () => boolean,
	onRestored?: (ids: string[]) => void
): ToastAction {
	return {
		label: 'Undo',
		onClick: () => {
			if (!isCurrent()) return;
			void (async () => {
				try {
					const done = await settleOnlyWithinOrganizationLifetime(
						undoArchives(orgId, typeof token === 'string' ? [token] : token),
						isCurrent
					);
					const { message, description, undone } = describeArchiveUndo(done);
					if (undone) toastStore.success(message, undefined, undefined, description);
					else toastStore.warning(message, undefined, undefined, description);
					if (!undone) return;
					if (done.restoredIds.length) onRestored?.(done.restoredIds);
					try {
						await invalidate('app:personnel-data');
					} catch {
						if (isCurrent())
							toastStore.warning('Undo was saved, but the roster could not be refreshed. Refresh to check it.');
					}
				} catch (caught) {
					if (isCurrent())
						toastStore.error(
							'Undo did not go through',
							undefined,
							undefined,
							caught instanceof Error ? caught.message : 'Nothing changed. Try again in a moment.'
						);
				}
			})();
		}
	};
}
