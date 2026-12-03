// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockAdapter } from '$lib/stores/core';
import { testCollectionSnapshots, testValueSnapshots } from '$lib/test-support/snapshotStores';
import { LaneWorkspace, type Lane } from './laneWorkspace.svelte';
import type { LaneSnapshot } from './laneSnapshot';

type Row = { id: string; name: string };

interface Hydration {
	orgId: string;
	confirmedChangesByTab: Record<string, number>;
	rows: LaneSnapshot<Row[]>;
	flags?: LaneSnapshot<string[]>;
}

interface Workspace {
	hydration: Hydration;
}

type Source = Workspace | { access: 'restricted' } | Promise<Workspace | { access: 'restricted' }>;

interface Shell {
	org: { id: string };
	user: { id: string };
	member: { role: string; capabilityMap: unknown; scopeSet: unknown };
}

function shellFor(orgId: string, role = 'admin'): Shell {
	return { org: { id: orgId }, user: { id: 'user-1' }, member: { role, capabilityMap: {}, scopeSet: null } };
}

function workspace(orgId: string, key: string, rows: Row[] | Promise<Row[]>, flags?: string[]): Workspace {
	return {
		hydration: {
			orgId,
			confirmedChangesByTab: {},
			rows: { snapshotKey: key, items: rows },
			...(flags ? { flags: { snapshotKey: key, items: flags } } : {})
		}
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()?.();
	vi.restoreAllMocks();
});

function mount(initial: { source: Source | undefined; shell: Shell }) {
	const rows = testCollectionSnapshots<Row>({
		adapter: createMockAdapter<Row>({ create: async (data) => ({ id: 'saved', ...data }) })
	});
	const flags = testValueSnapshots<string[]>([]);
	const left = vi.fn();
	const lane: Lane<Hydration> = {
		rows: {
			get orgId() {
				return rows.orgId;
			},
			get loadVersion() {
				return rows.loadVersion;
			},
			beginSnapshot: (since) => rows.beginSnapshot(since),
			unload: () => rows.unload(),
			leave: left
		},
		flags
	};
	let route = $state.raw<{ source: Source | undefined; shell: Shell }>({ ...initial });
	let instance!: LaneWorkspace<Workspace>;
	const destroy = $effect.root(() => {
		instance = new LaneWorkspace<Workspace>({ source: () => route.source, shell: () => route.shell, lane });
	});
	cleanups.push(destroy);
	flushSync();
	return {
		workspace: instance,
		rows,
		flags,
		left,
		destroy,
		show(next: Partial<{ source: Source | undefined; shell: Shell }>) {
			route = { ...route, ...next };
			flushSync();
		}
	};
}

const alpha: Row = { id: 'r-1', name: 'Alpha' };
const bravo: Row = { id: 'r-2', name: 'Bravo' };

describe('LaneWorkspace', () => {
	it('is pending until its streamed workspace has filled the stores, then ready with the rows', async () => {
		const streamed = deferred<Row[]>();
		const lane = mount({
			source: Promise.resolve(workspace('org-1', 'k1', streamed.promise)),
			shell: shellFor('org-1')
		});

		await settle();
		expect(lane.workspace.state.status).toBe('pending');
		expect(lane.rows.orgId).not.toBe('org-1');

		streamed.resolve([alpha]);
		await settle();
		expect(lane.workspace.state).toMatchObject({ status: 'ready', refresh: 'idle' });
		expect(lane.rows.items).toEqual([alpha]);
		expect(lane.rows.orgId).toBe('org-1');
	});

	it('keeps the rows on screen through a same-scope refresh until the newer rows arrive', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha]), shell: shellFor('org-1') });
		await settle();
		const shown = lane.workspace.value;

		const refreshed = deferred<Row[]>();
		lane.show({ source: Promise.resolve(workspace('org-1', 'k2', refreshed.promise)) });
		await settle();
		expect(lane.workspace.state).toMatchObject({ status: 'ready', refresh: 'pending' });
		expect(lane.workspace.value).toBe(shown);
		expect(lane.rows.items).toEqual([alpha]);

		refreshed.resolve([alpha, bravo]);
		await settle();
		expect(lane.workspace.state).toMatchObject({ status: 'ready', refresh: 'idle' });
		expect(lane.rows.items).toEqual([alpha, bravo]);
	});

	it('clears the rows at once when the Organization changes, and the old request never writes them back', async () => {
		const late = deferred<Row[]>();
		const lane = mount({ source: workspace('org-1', 'k1', [alpha]), shell: shellFor('org-1') });
		await settle();
		lane.show({ source: Promise.resolve(workspace('org-1', 'k2', late.promise)) });
		await settle();

		const next = deferred<Workspace>();
		lane.show({ source: next.promise, shell: shellFor('org-2') });
		expect(lane.workspace.state.status).toBe('pending');
		expect(lane.workspace.value).toBeUndefined();
		expect(lane.rows.items).toEqual([]);
		expect(lane.flags.orgId).toBe('');

		late.resolve([alpha, bravo]);
		await settle();
		expect(lane.rows.items).toEqual([]);

		next.resolve(workspace('org-2', 'k1', [bravo]));
		await settle();
		expect(lane.rows.items).toEqual([bravo]);
		expect(lane.rows.orgId).toBe('org-2');
	});

	it('clears the rows when access changes within the same Organization', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha, bravo]), shell: shellFor('org-1', 'admin') });
		await settle();

		const narrowed = deferred<Row[]>();
		lane.show({ source: workspace('org-1', 'k2', narrowed.promise), shell: shellFor('org-1', 'member') });
		expect(lane.workspace.state.status).toBe('pending');
		expect(lane.rows.items).toEqual([]);

		narrowed.resolve([bravo]);
		await settle();
		expect(lane.workspace.state.status).toBe('ready');
		expect(lane.rows.items).toEqual([bravo]);
	});

	it('waits for a workspace read under the new access instead of reusing the one read before it changed', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha, bravo]), shell: shellFor('org-1', 'admin') });
		await settle();

		lane.show({ shell: shellFor('org-1', 'member') });
		await settle();
		expect(lane.workspace.state.status).toBe('pending');
		expect(lane.rows.items).toEqual([]);

		lane.show({ source: workspace('org-1', 'k2', [bravo]) });
		await settle();
		expect(lane.workspace.state.status).toBe('ready');
		expect(lane.rows.items).toEqual([bravo]);
	});

	it('never lets a superseded refresh write over a newer one', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha]), shell: shellFor('org-1') });
		await settle();
		const older = deferred<Row[]>();
		lane.show({ source: workspace('org-1', 'k2', older.promise) });
		lane.show({ source: workspace('org-1', 'k3', [bravo]) });
		await settle();

		older.resolve([alpha]);
		await settle();
		expect(lane.rows.items).toEqual([bravo]);
		expect(lane.workspace.state).toMatchObject({ status: 'ready', refresh: 'idle' });
	});

	it('resets every store to belong to no Organization on denial, even one the server left out', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha], ['on']), shell: shellFor('org-1') });
		await settle();
		const pending = deferred<Row[]>();
		lane.show({ source: workspace('org-1', 'k2', pending.promise) });

		lane.show({ source: { access: 'restricted' } });
		expect(lane.workspace.state.status).toBe('restricted');
		expect({ rows: lane.rows.orgId, flags: lane.flags.orgId }).toEqual({ rows: '', flags: '' });
		expect(lane.rows.items).toEqual([]);

		pending.resolve([alpha]);
		await settle();
		expect(lane.rows.items).toEqual([]);
	});

	it('keeps the rows and reports the refresh as failed when a same-scope refresh fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const lane = mount({ source: workspace('org-1', 'k1', [alpha]), shell: shellFor('org-1') });
		await settle();

		lane.show({ source: Promise.reject(new Error('offline')) });
		await settle();
		expect(lane.workspace.state).toMatchObject({ status: 'ready', refresh: 'failed' });
		expect(lane.rows.items).toEqual([alpha]);

		lane.show({ source: workspace('org-1', 'k2', [bravo]) });
		await settle();
		expect(lane.workspace.state).toMatchObject({ status: 'ready', refresh: 'idle' });
	});

	it('keeps a change the store confirmed while an older refresh was streaming', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha]), shell: shellFor('org-1') });
		await settle();
		const older = deferred<Row[]>();
		lane.show({ source: workspace('org-1', 'k2', older.promise) });

		const saved = await lane.rows.store.add({ name: 'Charlie' });
		older.resolve([alpha]);
		await settle();
		expect(lane.rows.items).toEqual([alpha, saved]);
	});

	it('fills a store still holding another Organization from an earlier visit', async () => {
		const lane = mount({ source: undefined, shell: shellFor('org-1') });
		lane.rows.load([alpha], 'org-old');
		const streamed = deferred<Row[]>();
		lane.show({ source: workspace('org-1', 'k1', streamed.promise) });

		streamed.resolve([bravo]);
		await settle();
		expect({ orgId: lane.rows.orgId, items: lane.rows.items }).toEqual({ orgId: 'org-1', items: [bravo] });
	});

	it('skips an unchanged snapshot but fills the store again once it was emptied', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha]), shell: shellFor('org-1') });
		await settle();
		const loads = lane.rows.loadCount;

		lane.show({ source: workspace('org-1', 'k1', [alpha]) });
		await settle();
		expect(lane.rows.loadCount).toBe(loads);

		lane.rows.unload();
		lane.show({ source: workspace('org-1', 'k1', [alpha]) });
		await settle();
		expect({ orgId: lane.rows.orgId, items: lane.rows.items }).toEqual({ orgId: 'org-1', items: [alpha] });
	});

	it('fails when a streamed snapshot fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const lane = mount({
			source: workspace('org-1', 'k1', Promise.reject(new Error('rows unavailable'))),
			shell: shellFor('org-1')
		});
		await settle();
		expect(lane.workspace.state).toMatchObject({ status: 'failed', error: new Error('rows unavailable') });
	});

	it('fails with no workspace to keep when the first load fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const lane = mount({ source: Promise.reject(new Error('offline')), shell: shellFor('org-1') });
		await settle();
		expect(lane.workspace.state).toMatchObject({ status: 'failed', error: new Error('offline') });
	});

	it('tells each store when the workspace leaves the screen', async () => {
		const lane = mount({ source: workspace('org-1', 'k1', [alpha]), shell: shellFor('org-1') });
		await settle();
		expect(lane.left).not.toHaveBeenCalled();

		lane.destroy();
		expect(lane.left).toHaveBeenCalledOnce();
		expect(lane.rows.items).toEqual([alpha]);
	});
});
