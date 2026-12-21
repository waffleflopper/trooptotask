import { buildRequestError, classifyWrite, rejectedRequestMessage } from '$lib/stores/core';
import { GROUP_CHANGE_UNCONFIRMED_MESSAGE } from '../contracts';

/** The request may have reached the database: the reply was lost, unreadable or a server failure. */
export class GroupChangeUnconfirmedError extends Error {
	constructor(message = GROUP_CHANGE_UNCONFIRMED_MESSAGE) {
		super(message);
	}
}

async function failureOf(response: Response, resource: string): Promise<Error> {
	const failure = await buildRequestError(response, 'POST', resource);
	return classifyWrite(failure) === 'not-saved'
		? new Error(rejectedRequestMessage(failure, GROUP_CHANGE_UNCONFIRMED_MESSAGE))
		: new GroupChangeUnconfirmedError();
}

export interface GroupMembershipChange {
	groupId: string | null;
	movedIds: string[];
	unavailableIds: string[];
	previousGroupIds: ReadonlyMap<string, string | null>;
}

export async function moveGroupMembers(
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
		throw new GroupChangeUnconfirmedError();
	}
	if (!response.ok) throw await failureOf(response, 'personnel/group-membership');
	const result: unknown = await response.json().catch(() => null);
	const { movedIds, unavailableIds, previousGroupIds } = (result ?? {}) as {
		movedIds?: unknown;
		unavailableIds?: unknown;
		previousGroupIds?: unknown;
	};
	const requested = new Set(personnelIds);
	const isIdList = (ids: unknown): ids is string[] =>
		Array.isArray(ids) && ids.every((id) => typeof id === 'string' && requested.has(id));
	if (!isIdList(movedIds) || !isIdList(unavailableIds)) throw new GroupChangeUnconfirmedError();
	const moved = new Set(movedIds);
	const previous =
		previousGroupIds !== null && typeof previousGroupIds === 'object' && !Array.isArray(previousGroupIds)
			? Object.entries(previousGroupIds)
			: null;
	if (!previous?.every(([id, from]) => moved.has(id) && (from === null || typeof from === 'string')))
		throw new GroupChangeUnconfirmedError();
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
}

export async function undoGroupMoves(orgId: string, moves: readonly GroupMoveUndo[]): Promise<GroupMoveUndone> {
	let response: Response;
	try {
		response = await fetch(`/org/${orgId}/api/personnel/group-membership/undo`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ moves })
		});
	} catch {
		throw new GroupChangeUnconfirmedError();
	}
	if (!response.ok) throw await failureOf(response, 'personnel/group-membership/undo');
	const result: unknown = await response.json().catch(() => null);
	const { restoredIds, changedIds } = (result ?? {}) as Partial<GroupMoveUndone>;
	const requested = new Set(moves.map((move) => move.personnelId));
	const isIdList = (ids: unknown): ids is string[] =>
		Array.isArray(ids) && ids.every((id) => typeof id === 'string' && requested.has(id));
	if (!isIdList(restoredIds) || !isIdList(changedIds)) throw new GroupChangeUnconfirmedError();
	return { restoredIds, changedIds };
}
