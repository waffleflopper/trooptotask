// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { personnelStore } from '$features/personnel';
import type { Personnel, PersonnelWorkspaceResult } from '$features/personnel/contracts';

const navigation = vi.hoisted(() => ({
	goto: vi.fn(),
	invalidate: vi.fn(),
	invalidateAll: vi.fn(),
	beforeNavigate: vi.fn()
}));
const feedback = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('$app/navigation', () => navigation);
vi.mock('svelte-sonner', () => ({ toast: { ...feedback, dismiss: vi.fn() } }));
vi.mock('$features/app-shell', () => ({
	getAppShellContext: () => ({
		scopeSet: { kind: 'organization' },
		affordanceForFeatureAction: () => ({ allowed: true, visible: true, disabled: false, reason: 'allowed:capability' })
	})
}));

import Layout from './+layout.svelte';
import Page from './+page.svelte';
import RouteHarness from './PersonnelRouteView.test-support.svelte';
import { personnelWorkspaceLane } from './personnelWorkspaceLane';

const alpha = person('alpha', 'Alpha');
const bravo = person('bravo', 'Bravo');
const currentB = person('b-record', 'CurrentB');

function person(id: string, lastName: string): Personnel {
	return {
		id,
		rank: 'SGT',
		lastName,
		firstName: 'Test',
		mos: '68W',
		clinicRole: 'Medic',
		groupId: 'section',
		groupName: 'Section',
		archivedAt: null,
		ets: null,
		deros: null,
		slug: `${id}-test`
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
}

function workspace(orgId: string, rows: Personnel[]): PersonnelWorkspaceResult {
	return {
		laneKey: 'personnel',
		data: {
			personnel: rows,
			personnelLookup: [],
			groups: [],
			statusTypes: [],
			rankCatalog: [],
			pinnedGroups: [],
			lossWarningWindowDays: 180,
			awardTrackingAcknowledgedPersonnelIds: []
		},
		hydration: {
			orgId,
			confirmedChangesByTab: {},
			personnel: { snapshotKey: `${orgId}-personnel`, items: rows },
			groups: { snapshotKey: `${orgId}-groups`, items: [] },
			statusTypes: { snapshotKey: `${orgId}-statuses`, items: [] },
			pinnedGroups: { snapshotKey: `${orgId}-pins`, items: [] }
		}
	};
}

function routeData(orgId: string, data: PersonnelWorkspaceResult | Promise<PersonnelWorkspaceResult>) {
	return {
		shell: { org: { id: orgId, name: `Unit ${orgId}` } },
		personnel: { data },
		asOf: '2026-10-23',
		rosterSignals: new Promise(() => {})
	};
}

async function select(labels: string[]) {
	for (const name of labels) await fireEvent.click(await screen.findByRole('checkbox', { name }));
}

const archiveButton = () =>
	within(screen.getByRole('toolbar', { name: 'Selected people' })).getByRole('button', { name: 'Archive…' });

async function submit() {
	await fireEvent.click(archiveButton());
	const dialog = await screen.findByRole('alertdialog');
	await fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
}

function submittedIds(send: ReturnType<typeof vi.fn>): string[][] {
	return send.mock.calls.map((call) => JSON.parse(String(call[1].body)).ids);
}

async function settle(promise: Promise<unknown>) {
	await promise.catch(() => undefined);
	await tick();
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(2026, 9, 23, 12));
	navigation.invalidate.mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	Object.values(personnelWorkspaceLane).forEach((store) => store.unload());
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

describe('Personnel route archive retry lifetime', () => {
	it.each(['success', 'failure'] as const)(
		'disposes A’s held %s result while B retains its own pending selection',
		async (outcome) => {
			const a = deferred<Response>();
			const b = deferred<Response>();
			const send = vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
			vi.stubGlobal('fetch', send);
			const view = render(RouteHarness, { Layout, Page, data: routeData('a', workspace('a', [alpha])) });
			await select(['Select SGT Alpha, Test']);
			await submit();
			await waitFor(() => expect(send).toHaveBeenCalledOnce());
			await view.rerender({ data: routeData('b', workspace('b', [currentB])) });
			expect(screen.queryByRole('alertdialog')).toBeNull();
			expect(screen.queryByText('Alpha, Test')).toBeNull();
			await select(['Select SGT CurrentB, Test']);
			await submit();
			await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
			a.resolve(
				outcome === 'success'
					? Response.json({ archivedIds: ['alpha'], approvalRequestedIds: [], errors: [] })
					: new Response(null, { status: 503 })
			);
			await settle(a.promise);
			const currentDialog = screen.getByRole('alertdialog');
			expect(within(currentDialog).getByRole('button', { name: /Archive/ })).toHaveProperty('disabled', true);
			expect(personnelStore.getById('b-record')).toBeTruthy();
			for (const port of Object.values(feedback)) expect(port).not.toHaveBeenCalled();
			expect(navigation.invalidate).not.toHaveBeenCalled();
			b.resolve(Response.json({ archivedIds: [], approvalRequestedIds: ['b-record'], errors: [] }));
			await waitFor(() => expect(feedback.info).toHaveBeenCalledOnce());
			expect(send.mock.calls.map((call) => call[0])).toEqual([
				'/org/a/api/personnel/archive-batch',
				'/org/b/api/personnel/archive-batch'
			]);
		}
	);
	it('retains failed-only retry through a real layout refresh rejection after invalidation has returned', async () => {
		const initialWorkspace = deferred<PersonnelWorkspaceResult>();
		const refreshWorkspace = deferred<PersonnelWorkspaceResult>();
		const send = vi
			.fn()
			.mockResolvedValueOnce(
				Response.json({
					archivedIds: [],
					approvalRequestedIds: ['bravo'],
					errors: [{ id: 'alpha', message: 'source write failed' }]
				})
			)
			.mockResolvedValueOnce(Response.json({ archivedIds: ['alpha'], approvalRequestedIds: [], errors: [] }));
		vi.stubGlobal('fetch', send);
		const view = render(RouteHarness, { data: routeData('a', initialWorkspace.promise), Layout, Page });
		initialWorkspace.resolve(workspace('a', [alpha, bravo]));
		await settle(initialWorkspace.promise);
		await screen.findByText('Alpha, Test');
		expect(personnelStore.getById('bravo')).toBeTruthy();
		navigation.invalidate.mockImplementationOnce(async () => {
			await view.rerender({ data: routeData('a', refreshWorkspace.promise) });
		});
		await select(['Select SGT Alpha, Test', 'Select SGT Bravo, Test']);
		await submit();
		await waitFor(() => expect(archiveButton()).toHaveProperty('disabled', false));
		expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith('app:personnel-data');
		expect(feedback.info).toHaveBeenCalledOnce();
		refreshWorkspace.reject(new Error('readback connection failed'));
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toMatch(/refresh/i);
		expect(screen.getByText('Alpha, Test')).toBeTruthy();
		expect(screen.getByText('Bravo, Test')).toBeTruthy();
		expect(screen.getByRole('checkbox', { name: 'Select SGT Alpha, Test' }).getAttribute('aria-checked')).toBe('true');
		expect(screen.getByRole('checkbox', { name: 'Select SGT Bravo, Test' }).getAttribute('aria-checked')).toBe('false');
		expect(send).toHaveBeenCalledOnce();
		await submit();
		await waitFor(() => expect(feedback.success).toHaveBeenCalledOnce());
		expect(submittedIds(send)).toEqual([['alpha', 'bravo'], ['alpha']]);
		expect(personnelStore.getById('bravo')).toBeTruthy();
	});
});
