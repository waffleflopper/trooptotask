import { buildRequestError, rejectedRequestMessage } from '$lib/stores/core';
import { GROUP_CHANGE_UNCONFIRMED_MESSAGE } from '../contracts';
import { PEOPLE_PER_REQUEST, requestInBatches, type BatchInterruption } from './requestInBatches';

export interface GroupMembershipChange {
	groupId: string | null;
	movedIds: string[];
	unavailableIds: string[];
	previousGroupIds: ReadonlyMap<string, string | null>;
	/** Set when a later request failed: the first requests were saved, these People were not moved. */
	interrupted?: BatchInterruption;
}

/** Moves People in requests small enough to go through, so any number of People move in one action. */
export async function moveGroupMembers(
	orgId: string,
	personnelIds: string[],
	groupId: string | null
): Promise<GroupMembershipChange> {
	const { answers, interrupted } = await requestInBatches(
		personnelIds,
		PEOPLE_PER_REQUEST,
		(batch) => moveBatch(orgId, batch, groupId),
		GROUP_CHANGE_UNCONFIRMED_MESSAGE
	);
	return {
		groupId,
		movedIds: answers.flatMap((answer) => answer.movedIds),
		unavailableIds: answers.flatMap((answer) => answer.unavailableIds),
		previousGroupIds: new Map(answers.flatMap((answer) => [...answer.previousGroupIds])),
		...(interrupted && { interrupted })
	};
}

async function moveBatch(
	orgId: string,
	personnelIds: string[],
	groupId: string | null
): Promise<GroupMembershipChange> {
	let response: Response;
	try {
		response = await fetch(`/org/${orgId}/api/personnel/group-membership`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ personnelIds, groupId })
		});
	} catch {
		throw new Error(GROUP_CHANGE_UNCONFIRMED_MESSAGE);
	}
	if (!response.ok) {
		const failure = await buildRequestError(response, 'POST', 'personnel/group-membership');
		throw new Error(rejectedRequestMessage(failure, GROUP_CHANGE_UNCONFIRMED_MESSAGE));
	}
	const result: unknown = await response.json().catch(() => null);
	const { movedIds, unavailableIds, previousGroupIds } = (result ?? {}) as {
		movedIds?: unknown;
		unavailableIds?: unknown;
		previousGroupIds?: unknown;
	};
	const requested = new Set(personnelIds);
	const isIdList = (ids: unknown): ids is string[] =>
		Array.isArray(ids) && ids.every((id) => typeof id === 'string' && requested.has(id));
	if (!isIdList(movedIds) || !isIdList(unavailableIds)) throw new Error(GROUP_CHANGE_UNCONFIRMED_MESSAGE);
	const moved = new Set(movedIds);
	const previous =
		previousGroupIds !== null && typeof previousGroupIds === 'object' && !Array.isArray(previousGroupIds)
			? Object.entries(previousGroupIds)
			: null;
	if (!previous?.every(([id, from]) => moved.has(id) && (from === null || typeof from === 'string')))
		throw new Error(GROUP_CHANGE_UNCONFIRMED_MESSAGE);
	return { groupId, movedIds, unavailableIds, previousGroupIds: new Map(previous as [string, string | null][]) };
}

export interface GroupMoveUndo {
	personnelId: string;
	fromGroupId: string | null;
	toGroupId: string | null;
}

export interface GroupMoveUndone {
	restoredIds: string[];
	changedIds: string[];
	/** Set when a later request failed: the first requests were undone, these People were not. */
	interrupted?: BatchInterruption;
}

export async function undoGroupMoves(orgId: string, moves: readonly GroupMoveUndo[]): Promise<GroupMoveUndone> {
	const { answers, interrupted } = await requestInBatches(
		moves.map((move) => move.personnelId),
		PEOPLE_PER_REQUEST,
		(batch) => {
			const inBatch = new Set(batch);
			return undoBatch(
				orgId,
				moves.filter((move) => inBatch.has(move.personnelId))
			);
		},
		GROUP_CHANGE_UNCONFIRMED_MESSAGE
	);
	return {
		restoredIds: answers.flatMap((answer) => answer.restoredIds),
		changedIds: answers.flatMap((answer) => answer.changedIds),
		...(interrupted && { interrupted })
	};
}

async function undoBatch(orgId: string, moves: readonly GroupMoveUndo[]): Promise<GroupMoveUndone> {
	let response: Response;
	try {
		response = await fetch(`/org/${orgId}/api/personnel/group-membership/undo`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ moves })
		});
	} catch {
		throw new Error(GROUP_CHANGE_UNCONFIRMED_MESSAGE);
	}
	if (!response.ok) {
		const failure = await buildRequestError(response, 'POST', 'personnel/group-membership/undo');
		throw new Error(rejectedRequestMessage(failure, GROUP_CHANGE_UNCONFIRMED_MESSAGE));
	}
	const result: unknown = await response.json().catch(() => null);
	const { restoredIds, changedIds } = (result ?? {}) as Partial<GroupMoveUndone>;
	const requested = new Set(moves.map((move) => move.personnelId));
	const isIdList = (ids: unknown): ids is string[] =>
		Array.isArray(ids) && ids.every((id) => typeof id === 'string' && requested.has(id));
	if (!isIdList(restoredIds) || !isIdList(changedIds)) throw new Error(GROUP_CHANGE_UNCONFIRMED_MESSAGE);
	return { restoredIds, changedIds };
}
