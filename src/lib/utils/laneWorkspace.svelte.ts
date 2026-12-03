import { untrack } from 'svelte';
import {
	confirmedBeforeRequest,
	type ConfirmedChangesByTab,
	type SnapshotRead,
	type SnapshotTarget
} from '$lib/stores/core';
import type { LaneSnapshot, SnapshotDateRange } from './laneSnapshot';
import { isPromiseLike, normalizeDeferredError } from './streamedRouteData';

export interface LaneHydration {
	orgId: string;
	confirmedChangesByTab: ConfirmedChangesByTab;
}

type SnapshotValue<S> = S extends LaneSnapshot<infer V> ? V : never;
type SnapshotKeys<H> = {
	[K in keyof H]-?: NonNullable<H[K]> extends LaneSnapshot<unknown> ? K : never;
}[keyof H];

/** The store each of a lane's snapshots fills. A store whose snapshot the server left out is still cleared on denial. */
export type Lane<H> = { [K in SnapshotKeys<H>]-?: SnapshotTarget<SnapshotValue<NonNullable<H[K]>>> };

/** A store whose snapshot reaches past its date range, so the lane says what the snapshot replaces. */
export function overrideCoverage<V, T>(
	target: SnapshotTarget<V, T>,
	covers: (value: V, range: SnapshotDateRange | undefined) => (item: T) => boolean
): SnapshotTarget<V> {
	return {
		get orgId() {
			return target.orgId;
		},
		get loadVersion() {
			return target.loadVersion;
		},
		unload: () => target.unload(),
		leave: target.leave && (() => target.leave?.()),
		beginSnapshot(since) {
			const read = target.beginSnapshot(since);
			return {
				apply: (value, orgId, options) =>
					read.apply(value, orgId, { ...options, overrideCoverage: covers(value, options?.range) }),
				close: () => read.close()
			};
		}
	};
}

export type LaneWorkspaceState<W> =
	| { status: 'absent' }
	| { status: 'pending' }
	| { status: 'failed'; error: Error }
	| { status: 'restricted' }
	| { status: 'ready'; value: W; refresh: 'idle' | 'pending' | 'failed' };

type Restricted = { access: 'restricted' };

interface ShellAccess {
	org: { id: string };
	user?: { id: string };
	member?: { role: unknown; capabilityMap: unknown; scopeSet: unknown };
}

export interface LaneWorkspaceOptions<W extends { hydration: LaneHydration }> {
	source: () => W | Restricted | Promise<W | Restricted> | null | undefined;
	/** Who is looking at which Organization. A workspace is never shown under another scope. */
	shell: () => ShellAccess | null | undefined;
	lane: Lane<W['hydration']>;
}

type Settled<W> = { scope: string; source: unknown } & (
	| { status: 'ready'; value: W; refreshError: Error | null }
	| { status: 'restricted' }
	| { status: 'failed'; error: Error }
);

interface Applied {
	orgId: string;
	snapshotKey: string;
	loadVersion: number | undefined;
}

class LaneRequest {
	live = true;
	#reads = new Set<SnapshotRead<unknown>>();

	open(read: SnapshotRead<unknown>): SnapshotRead<unknown> {
		this.#reads.add(read);
		return read;
	}

	close(read: SnapshotRead<unknown>): void {
		if (this.#reads.delete(read)) read.close();
	}

	end(): void {
		this.live = false;
		for (const read of this.#reads) read.close();
		this.#reads.clear();
	}
}

function workspaceScope(shell: ShellAccess | null | undefined): string {
	return JSON.stringify([
		shell?.org.id,
		shell?.user?.id,
		shell?.member?.role,
		shell?.member?.capabilityMap,
		shell?.member?.scopeSet
	]);
}

/**
 * One mount's Lane workspace: it fills the lane's stores from the streamed workspace and says what the region shows.
 * A refresh in the same scope keeps the last workspace on screen until the new one is applied, and keeps it when the
 * refresh fails. A change of Organization or access drops it and clears the lane's stores; so does a denial.
 */
export class LaneWorkspace<W extends { hydration: LaneHydration }> {
	readonly #options: LaneWorkspaceOptions<W>;
	readonly #applied = new Map<SnapshotTarget<unknown>, Applied>();
	readonly #sourceScopes = new WeakMap<object, string>();
	#settled = $state.raw<Settled<W> | null>(null);
	#scope = $derived.by(() => workspaceScope(this.#options.shell()));
	#state = $derived.by((): LaneWorkspaceState<W> => {
		const source = this.#options.source();
		if (source == null) return { status: 'absent' };
		const settled = this.#settled;
		if (!settled || settled.scope !== this.#scope) return { status: 'pending' };
		const answered = settled.source === source;
		if (settled.status === 'ready') {
			const refresh = !answered ? 'pending' : settled.refreshError ? 'failed' : 'idle';
			return { status: 'ready', value: settled.value, refresh };
		}
		if (!answered) return { status: 'pending' };
		return settled.status === 'failed' ? { status: 'failed', error: settled.error } : { status: 'restricted' };
	});

	constructor(options: LaneWorkspaceOptions<W>) {
		this.#options = options;
		let shownScope: string | undefined;
		$effect(() => {
			const source = options.source();
			const scope = this.#scope;
			untrack(() => {
				if (shownScope !== undefined && shownScope !== scope) this.#unload();
				shownScope = scope;
				if (this.#settled && this.#settled.scope !== scope) this.#settled = null;
			});
			if (source == null || !this.#claim(source, scope)) return;
			const request = new LaneRequest();
			untrack(() => this.#load(source, scope, request));
			return () => request.end();
		});
		$effect(() => () => untrack(() => this.#targets().forEach(([, target]) => target.leave?.())));
	}

	get state(): LaneWorkspaceState<W> {
		return this.#state;
	}

	/** The workspace on screen: the last one applied in this scope. */
	get value(): W | undefined {
		return this.#state.status === 'ready' ? this.#state.value : undefined;
	}

	#targets(): [string, SnapshotTarget<unknown>][] {
		return Object.entries(this.#options.lane) as [string, SnapshotTarget<unknown>][];
	}

	#claim(source: object, scope: string): boolean {
		const claimedBy = this.#sourceScopes.get(source);
		if (claimedBy !== undefined && claimedBy !== scope) return false;
		this.#sourceScopes.set(source, scope);
		return true;
	}

	#unload(): void {
		this.#applied.clear();
		for (const [, target] of this.#targets()) target.unload();
	}

	#load(source: W | Restricted | Promise<W | Restricted>, scope: string, request: LaneRequest): void {
		const fail = (cause: unknown) => {
			if (!request.live) return;
			request.end();
			const error = normalizeDeferredError(cause, 'The workspace could not be loaded');
			console.error('[lane-workspace]', error);
			const kept = this.#settled;
			this.#settled =
				kept?.status === 'ready' && kept.scope === scope
					? { ...kept, source, refreshError: error }
					: { scope, source, status: 'failed', error };
		};
		const receive = (result: W | Restricted) => {
			if (!request.live) return;
			if ('access' in result) {
				request.end();
				this.#unload();
				this.#settled = { scope, source, status: 'restricted' };
				return;
			}
			const show = () => {
				if (request.live) this.#settled = { scope, source, status: 'ready', value: result, refreshError: null };
			};
			let applying: Promise<void> | undefined;
			try {
				applying = this.#apply(result.hydration, request);
			} catch (error) {
				fail(error);
				return;
			}
			if (applying) applying.then(show, fail);
			else show();
		};
		if (isPromiseLike(source)) source.then(receive, fail);
		else receive(source);
	}

	#apply(hydration: LaneHydration, request: LaneRequest): Promise<void> | undefined {
		const { orgId } = hydration;
		const since = confirmedBeforeRequest(hydration.confirmedChangesByTab);
		const streaming: Promise<void>[] = [];
		for (const [name, target] of this.#targets()) {
			const snapshot = (hydration as unknown as Record<string, LaneSnapshot<unknown> | undefined>)[name];
			if (!snapshot || this.#holds(target, orgId, snapshot.snapshotKey)) continue;
			const read = request.open(target.beginSnapshot(since));
			const loadVersion = target.loadVersion;
			const orgBefore = target.orgId;
			const noNewerLoad = () => target.loadVersion === loadVersion && [orgId, orgBefore, ''].includes(target.orgId);
			const write = (items: unknown) => {
				if (!request.live) return;
				if (noNewerLoad()) {
					read.apply(items, orgId, { range: snapshot.range });
					this.#applied.set(target, { orgId, snapshotKey: snapshot.snapshotKey, loadVersion: target.loadVersion });
				}
				request.close(read);
			};
			if (isPromiseLike(snapshot.items)) streaming.push(snapshot.items.then(write));
			else write(snapshot.items);
		}
		return streaming.length > 0 ? Promise.all(streaming).then(() => {}) : undefined;
	}

	#holds(target: SnapshotTarget<unknown>, orgId: string, snapshotKey: string): boolean {
		const applied = this.#applied.get(target);
		return (
			target.orgId === orgId &&
			applied?.orgId === orgId &&
			applied.snapshotKey === snapshotKey &&
			applied.loadVersion === target.loadVersion
		);
	}
}
