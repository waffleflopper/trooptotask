import { isHttpError } from '@sveltejs/kit';
import type { DatedLaneSnapshot, LaneSnapshot, SnapshotDateRange } from '$lib/utils/laneSnapshot';

export interface DeferredData<T> {
	data: Promise<T>;
}

/** SvelteKit drops a page's streamed promise when a sibling load throws; left unobserved, its rejection kills the server. */
export function keepStreamedRejectionObserved<T>(data: Promise<T>): Promise<T> {
	data.catch(() => {});
	return data;
}

export type ResolvedSnapshotKeyStrategy = 'hash' | 'random';

interface CreateSnapshotKeyOptions {
	resolved?: ResolvedSnapshotKeyStrategy;
}

const deferredSnapshotKeys = new WeakMap<object, string>();
let fallbackSnapshotCounter = 0;

export function isPromiseLike<T>(value: unknown): value is Promise<T> {
	return (
		!!value &&
		(typeof value === 'object' || typeof value === 'function') &&
		typeof (value as { then?: unknown }).then === 'function'
	);
}

function generateSnapshotId(prefix: string): string {
	const randomId = globalThis.crypto?.randomUUID?.();
	if (randomId) {
		return `${prefix}:${randomId}`;
	}

	fallbackSnapshotCounter = (fallbackSnapshotCounter + 1) % 1_000_000;
	return `${prefix}:fallback:${fallbackSnapshotCounter}`;
}

function hashSnapshotContent(content: string): string {
	let hash = 2166136261;
	for (let index = 0; index < content.length; index += 1) {
		hash ^= content.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36);
}

function createResolvedSnapshotKey(value: unknown, strategy: ResolvedSnapshotKeyStrategy): string {
	if (strategy === 'random') {
		return generateSnapshotId('resolved');
	}

	try {
		const content = JSON.stringify(value) ?? String(value);
		return `resolved:${content.length}:${hashSnapshotContent(content)}`;
	} catch {
		return generateSnapshotId('resolved');
	}
}

export function createWorkspaceSnapshotKey(value: unknown, options: CreateSnapshotKeyOptions = {}): string {
	if (isPromiseLike(value)) {
		let key = deferredSnapshotKeys.get(value);
		if (!key) {
			key = generateSnapshotId('deferred');
			deferredSnapshotKeys.set(value, key);
		}
		return key;
	}

	return createResolvedSnapshotKey(value, options.resolved ?? 'hash');
}

export function createCompositeWorkspaceSnapshotKey(
	parts: Record<string, unknown>,
	options: CreateSnapshotKeyOptions = {}
): string {
	return createWorkspaceSnapshotKey(
		Object.fromEntries(
			Object.keys(parts)
				.sort()
				.map((key) => [key, createWorkspaceSnapshotKey(parts[key], options)])
		),
		options
	);
}

interface CreateLaneSnapshotOptions {
	resolvedSnapshotKey?: ResolvedSnapshotKeyStrategy;
}

export function createLaneSnapshot<V>(items: V | Promise<V>, options: CreateLaneSnapshotOptions = {}): LaneSnapshot<V> {
	return { snapshotKey: createWorkspaceSnapshotKey(items, { resolved: options.resolvedSnapshotKey }), items };
}

export function createDatedLaneSnapshot<V>(
	items: V | Promise<V>,
	range: SnapshotDateRange,
	options: CreateLaneSnapshotOptions = {}
): DatedLaneSnapshot<V> {
	return {
		snapshotKey: createCompositeWorkspaceSnapshotKey({ items, range }, { resolved: options.resolvedSnapshotKey }),
		items,
		range
	};
}

export interface RestrictedWorkspace<TLane extends string> {
	laneKey: TLane;
	access: 'restricted';
}

/** Stream a lane denial as a restricted result so the layout can show it instead of failing hydration. */
export function settleWorkspaceDenial<T, TLane extends string>(
	data: Promise<T>,
	laneKey: TLane
): Promise<T | RestrictedWorkspace<TLane>> {
	return keepStreamedRejectionObserved(
		data.catch((cause: unknown) => {
			if (isHttpError(cause, 403)) return { laneKey, access: 'restricted' } as const;
			throw cause;
		})
	);
}
