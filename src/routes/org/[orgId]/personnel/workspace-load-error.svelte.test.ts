// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { Personnel, PersonnelWorkspaceResult } from '$features/personnel/contracts';

const navigation = vi.hoisted(() => ({
	goto: vi.fn(),
	invalidate: vi.fn(),
	invalidateAll: vi.fn(),
	beforeNavigate: vi.fn()
}));
vi.mock('$app/navigation', () => navigation);
vi.mock('$features/app-shell', () => ({
	getAppShellContext: () => ({
		orgId: 'org-1',
		orgUrlSegment: 'unit',
		orgName: 'Unit',
		scopeSet: { kind: 'organization' },
		affordanceForFeatureAction: () => ({ allowed: true, visible: true, disabled: false, reason: 'allowed:capability' })
	})
}));

import Layout from './+layout.svelte';
import ImportPage from './import/+page.svelte';
import DetailPage from './[personnelSlug]/+page.svelte';
import RouteHarness from './PersonnelRouteTestView.svelte';
import { personnelWorkspaceLane } from './personnelWorkspaceLane';

afterEach(() => {
	cleanup();
	Object.values(personnelWorkspaceLane).forEach((store) => store.unload());
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	navigation.invalidateAll.mockReset();
});

const person: Personnel = {
	id: 'person-1',
	slug: 'rivera-monica',
	rank: 'SGT',
	lastName: 'Rivera',
	firstName: 'Monica',
	mos: '68W',
	clinicRole: 'Medic',
	groupId: 'group-1',
	groupName: 'Alpha',
	archivedAt: null,
	ets: null,
	deros: null
};

const pending = <T>() => new Promise<T>(() => {});

function rejectedRouteData() {
	const rejected = Promise.reject(new Error('personnel failed'));
	rejected.catch(() => {});
	return {
		shell: { org: { id: 'org-1', name: 'Unit' } },
		personnel: { data: rejected },
		personnelDetailHeader: { person },
		asOf: '2026-10-06',
		overview: {
			nextDays: pending(),
			attention: pending(),
			openFollowUps: pending(),
			evaluation: pending(),
			reach: pending(),
			lastCounseling: pending(),
			latestNote: pending()
		}
	};
}

it.each([
	['person record', DetailPage],
	['import', ImportPage]
])(
	'replaces the %s page with the Personnel load error and a working retry when the streamed workspace rejects',
	async (_name, Page) => {
		const reload = vi.fn();
		vi.stubGlobal('location', { ...window.location, reload });

		render(RouteHarness, { data: rejectedRouteData(), Layout, Page });

		expect((await screen.findByRole('alert')).textContent).toContain('Unable to load Personnel');
		await fireEvent.click(screen.getByRole('button', { name: 'Retry Personnel' }));
		expect(reload).toHaveBeenCalledTimes(1);
	}
);

const workspace: PersonnelWorkspaceResult = {
	laneKey: 'personnel',
	data: {
		personnel: [person],
		personnelLookup: [],
		groups: [],
		statusTypes: [],
		rankCatalog: [],
		pinnedGroups: [],
		lossWarningWindowDays: 180,
		awardTrackingAcknowledgedPersonnelIds: []
	},
	hydration: {
		orgId: 'org-1',
		confirmedChangesByTab: {},
		personnel: { snapshotKey: 'personnel', items: [person] },
		groups: { snapshotKey: 'groups', items: [] },
		statusTypes: { snapshotKey: 'statuses', items: [] },
		pinnedGroups: { snapshotKey: 'pins', items: [] }
	}
};

function importRouteData(
	personnelImport: Promise<unknown>,
	data: PersonnelWorkspaceResult | Promise<PersonnelWorkspaceResult> = workspace
) {
	personnelImport.catch(() => {});
	return { shell: { org: { id: 'org-1', name: 'Unit' } }, personnel: { data }, personnelImport };
}

it('keeps the import on screen under a Personnel refresh error with a working retry when a refresh rejects', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const imported = Promise.resolve({ dodIds: [], archived: [] });
	const view = render(RouteHarness, { data: importRouteData(imported), Layout, Page: ImportPage });
	const fileStep = await screen.findByRole('complementary');

	const refresh = Promise.reject(new Error('personnel failed'));
	refresh.catch(() => {});
	await view.rerender({ data: importRouteData(imported, refresh) });

	expect((await screen.findByRole('alert')).textContent).toContain('Personnel could not be refreshed');
	expect(screen.getByRole('complementary')).toBe(fileStep);
	await fireEvent.click(screen.getByRole('button', { name: 'Retry Personnel' }));
	expect(navigation.invalidateAll).toHaveBeenCalledTimes(1);
});

it('shows the import load error instead of a loading import when its first DoD ID read rejects', async () => {
	render(RouteHarness, {
		data: importRouteData(Promise.reject(new Error('ids failed'))),
		Layout,
		Page: ImportPage
	});

	await screen.findByRole('alert');
	expect(screen.queryByLabelText('Loading import')).toBeNull();
	expect(screen.queryByRole('complementary')).toBeNull();
});

it('keeps the import on screen with a refresh error when a later DoD ID read rejects', async () => {
	const view = render(RouteHarness, {
		data: importRouteData(Promise.resolve({ dodIds: [], archived: [] })),
		Layout,
		Page: ImportPage
	});
	const fileStep = await screen.findByRole('complementary');

	await view.rerender({ data: importRouteData(Promise.reject(new Error('refresh failed'))) });

	await screen.findByRole('alert');
	expect(screen.getByRole('complementary')).toBe(fileStep);
});
