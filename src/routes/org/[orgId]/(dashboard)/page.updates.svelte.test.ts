// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createClientAccess } from '$lib/access/clientAccess';
import { createReadyAppShellRouteData } from '../appShell.test-support';
import type { DashboardPageSummaryData } from '$features/dashboard/contracts';
import { dashboardWorkspaceLane } from '$features/dashboard';
import DashboardRoute from './dashboardRoute.test.svelte';
import { emptyDashboardHydration } from './dashboardWorkspace.test-support';

vi.mock('$features/app-shell', () => ({
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), autoShowWhatsNew: vi.fn() })
}));
vi.mock('$features/dashboard', async () => ({
	...(await vi.importActual<typeof import('$features/dashboard')>('$features/dashboard')),
	DashboardPageView: (await import('./DashboardUpdatesTestView.svelte')).default
}));
afterEach(() => {
	cleanup();
	Object.values(dashboardWorkspaceLane).forEach((store) => store.unload());
	vi.unstubAllGlobals();
});

function summary(current: number, expiredIds: string[] = []): DashboardPageSummaryData {
	return {
		trainingSummary: {
			stats: {
				total: 3,
				current,
				expired: 3 - current,
				warningOrange: 0,
				warningYellow: 0,
				notCompleted: 0,
				notRequired: 0
			},
			expiredByType: expiredIds.length ? [{ trainingTypeId: 'cpr', personnelIds: expiredIds, maxDaysLate: 5 }] : [],
			dueSoonByType: [],
			expiredPersonnelCount: expiredIds.length,
			missingPersonnelCount: 0,
			groupDelinquencies: []
		},
		ictlSummary: null,
		onboardingTrainingCompletions: [],
		onboardingPersonnelIds: []
	};
}
function data(orgId: string, value: DashboardPageSummaryData | Promise<DashboardPageSummaryData> = summary(1)) {
	return {
		...createReadyAppShellRouteData({ orgId, role: 'owner' }),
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
					personnel: [],
					groups: [],
					statusTypes: [],
					trainingTypes: [],
					specialDays: [],
					strengthFloorPercent: 80
				},
				hydration: emptyDashboardHydration(orgId)
			}
		},
		viewerDay: { date: '2026-10-19', timeZone: 'UTC' },
		summary: value
	};
}
function renderRoute(routeData: ReturnType<typeof data> & { adminAttention?: null }) {
	const view = render(DashboardRoute, { props: { data: routeData as never } });
	return { rerender: (next: ReturnType<typeof data>) => view.rerender({ data: next as never }) };
}
function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
}
const value = () => screen.getByLabelText('Current people').textContent;
const refresh = () => fireEvent.click(screen.getByRole('button', { name: 'Refresh summary' }));

describe('Dashboard Tasking read', () => {
	it("asks again for the page's day, so the forecast lane covers the same 14 days as the forecast", async () => {
		const fetchMock = vi.fn().mockReturnValue(new Promise<Response>(() => {}));
		vi.stubGlobal('fetch', fetchMock);
		renderRoute(data('org-1'));

		await fireEvent.click(screen.getByRole('button', { name: 'Retry Taskings' }));

		expect(fetchMock.mock.calls[0][0]).toBe('/org/org-1/api/dashboard/taskings?asOf=2026-10-19');
	});
});

describe('Dashboard summary endpoint refresh', () => {
	it('ignores a refresh after Organization navigation, including a return to the original Organization', async () => {
		const pending = deferred<Response>();
		vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(pending.promise));
		const view = renderRoute(data('org-1'));
		await waitFor(() => expect(value()).toBe('1'));
		await refresh();
		await view.rerender(data('org-2', summary(2)));
		await waitFor(() => expect(value()).toBe('2'));
		pending.resolve(Response.json(summary(3)));
		await tick();
		await tick();
		expect(value()).toBe('2');
		await view.rerender(data('org-1', summary(1)));
		await waitFor(() => expect(value()).toBe('1'));
	});
});
