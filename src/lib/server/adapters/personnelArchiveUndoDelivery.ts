import {
	cancelDeletionRequest,
	type DeletionRequestCancellationPort,
	type DeletionRequestStore
} from '$features/deletion-requests/index.server';
import { restoreArchivedPersonnel, verifyArchiveUndo } from '$features/personnel/index.server';
import { fail, RequestFailure } from '$lib/errors';

export interface PersonnelArchiveUndoResult {
	restoredIds: string[];
	changedIds: string[];
	withdrawnRequestIds: string[];
	reviewedRequestIds: string[];
}

type PersonnelArchiveUndoContext = Parameters<typeof restoreArchivedPersonnel>[0];

export async function undoPersonnelArchive(
	ctx: PersonnelArchiveUndoContext,
	input: { token: unknown },
	dependencies: { store: Pick<DeletionRequestStore, 'findPendingById'>; cancellation: DeletionRequestCancellationPort }
): Promise<PersonnelArchiveUndoResult> {
	const verdict = verifyArchiveUndo(input.token, { orgId: ctx.auth.orgId, actorId: ctx.auth.userId }, Date.now());
	if (!verdict.ok) {
		if (verdict.reason === 'expired') fail(410, 'This Undo has expired.');
		fail(403, 'This Undo is not available.');
	}
	const { claims } = verdict;

	const [people, requests] = await Promise.all([
		claims.personnelIds.length
			? restoreArchivedPersonnel(ctx, { archivedAt: claims.archivedAt, personnelIds: claims.personnelIds })
			: { restoredIds: [], changedIds: [] },
		Promise.allSettled(
			claims.requestIds.map((id) => cancelDeletionRequest({ auth: ctx.auth, audit: ctx.audit, ...dependencies }, id))
		)
	]);

	const withdrawnRequestIds: string[] = [];
	const reviewedRequestIds: string[] = [];
	let unexpected: unknown;
	requests.forEach((outcome, index) => {
		const id = claims.requestIds[index];
		if (outcome.status === 'fulfilled') withdrawnRequestIds.push(id);
		else if (outcome.reason instanceof RequestFailure && outcome.reason.status === 404) reviewedRequestIds.push(id);
		else unexpected ??= outcome.reason;
	});
	if (unexpected) throw unexpected;
	return { ...people, withdrawnRequestIds, reviewedRequestIds };
}
