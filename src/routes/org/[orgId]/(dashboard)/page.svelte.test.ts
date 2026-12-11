// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { cleanup, render, screen } from '@testing-library/svelte';
import { createClientAccess } from '$lib/access/clientAccess';
import { dashboardWorkspaceLane } from '$features/dashboard';
import type { DashboardPageSummaryData } from '$features/dashboard/contracts';
import { createReadyAppShellRouteData } from '../appShell.test-support';
import DashboardRoute from './dashboardRoute.test.svelte';

vi.mock('$features/app-shell', () => ({
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), autoShowWhatsNew: vi.fn() })
}));

afterEach(() => {
	cleanup();
	Object.values(dashboardWorkspaceLane).forEach((store) => store.unload());
});

const summary: DashboardPageSummaryData = {
	trainingSummary: {
		stats: { total: 0, current: 0, expired: 0, warningOrange: 0, warningYellow: 0, notCompleted: 0, notRequired: 0 },
		expiredByType: [],
		dueSoonByType: [],
		expiredPersonnelCount: 0,
		missingPersonnelCount: 0,
		groupDelinquencies: []
	},
	ictlSummary: null,
	onboardingTrainingCompletions: [],
	onboardingPersonnelIds: []
};

function routeData(value: DashboardPageSummaryData | Promise<DashboardPageSummaryData>) {
	const orgId = 'org-1';
	const range = { rangeStart: '2026-10-19', rangeEnd: '2026-11-01' };
	const empty = (key: string) => ({ snapshotKey: `${key}:${orgId}`, items: [] });
	return {
		...createReadyAppShellRouteData({ orgId, orgName: 'Test Unit', userId: 'user-1', role: 'owner' }),
		dashboard: {
			data: {
				workspaceKey: 'dashboard',
				data: {
					availabilityEntries: [],
					assignmentTypes: [],
					todayAssignments: [],
					pinnedGroups: [],
					ratingSchemeEntries: [],
					activeOnboardings: [],
					hasAnyOnboardingTemplate: true,
					personnel: [],
					groups: [],
					statusTypes: [],
					trainingTypes: [{ id: 'training-1', name: 'SHARP' }],
					specialDays: [],
					strengthFloorPercent: 80
				},
				hydration: {
					orgId,
					confirmedChangesByTab: {},
					personnel: empty('personnel'),
					groups: empty('groups'),
					statusTypes: empty('status-types'),
					availabilityEntries: { snapshotKey: `availability:${orgId}`, items: [], range },
					calendarAssignments: {
						snapshotKey: `assignments:${orgId}`,
						items: { types: [], assignments: [] },
						range
					},
					trainingTypes: empty('training-types'),
					pinnedGroups: empty('pinned')
				}
			}
		},
		viewerDay: { date: '2026-10-19', timeZone: 'UTC' },
		summary: value
	};
}

function deferred() {
	let resolve!: (value: DashboardPageSummaryData) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<DashboardPageSummaryData>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, resolve, reject };
}

function trainingColumn() {
	return screen.getByRole('heading', { level: 3, name: 'Training' }).parentElement!;
}

describe('dashboard page', () => {
	it('shows the bootstrap while the summary streams, then fills the Training column in place', async () => {
		const stream = deferred();
		render(DashboardRoute, { props: { data: routeData(stream.promise) as never } });

		expect(await screen.findByText('Loading Training currency')).toBeTruthy();
		expect(screen.queryByText('Loading Dashboard')).toBeNull();
		expect(screen.getByRole('region', { name: 'Readiness' }).getAttribute('aria-busy')).toBe('false');
		const pendingColumn = trainingColumn();

		stream.resolve(summary);

		expect(await screen.findByText(/No Soldiers in scope\./)).toBeTruthy();
		expect(trainingColumn()).toBe(pendingColumn);
		expect(screen.queryByText('Loading Training currency')).toBeNull();
	});

	it('shows the load error in the Training column when the first summary fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const stream = deferred();
		render(DashboardRoute, { props: { data: routeData(stream.promise) as never } });
		await screen.findByText('Loading Training currency');

		stream.reject(new Error('Summary unavailable'));

		expect(await screen.findByText("Couldn't load Training currency. Reload the page to try again.")).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Retry Dashboard' })).toBeTruthy();
	});

	it('keeps the last numbers when a later summary fails', async () => {
		const view = render(DashboardRoute, { props: { data: routeData(summary) as never } });
		await screen.findByText(/No Soldiers in scope\./);

		const refresh = deferred();
		await view.rerender({ data: routeData(refresh.promise) as never });
		refresh.reject(new Error('Summary unavailable'));
		await refresh.promise.catch(() => {});
		await tick();

		expect(screen.getByText(/No Soldiers in scope\./)).toBeTruthy();
		expect(screen.queryByText(/Couldn't load/)).toBeNull();
		expect(screen.queryByText('Loading Training currency')).toBeNull();
	});
});
