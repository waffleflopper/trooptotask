// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createReadyAppShellRouteData } from '../appShell.test-support';
import { createClientAccess } from '$lib/access/clientAccess';
import { dashboardWorkspaceLane } from '$features/dashboard';
import DashboardRoute from './dashboardRoute.test.svelte';
import { emptyDashboardHydration } from './dashboardWorkspace.test-support';

afterEach(() => {
	cleanup();
	Object.values(dashboardWorkspaceLane).forEach((store) => store.unload());
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	autoShowWhatsNew.mockClear();
});

const autoShowWhatsNew = vi.hoisted(() => vi.fn());

vi.mock('$features/app-shell', () => ({
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), autoShowWhatsNew })
}));

function makePageData(overrides: Record<string, unknown> = {}) {
	const orgId = typeof overrides.orgId === 'string' ? overrides.orgId : 'org-1';
	const orgName = typeof overrides.orgName === 'string' ? overrides.orgName : 'Test Unit';
	const userRole = typeof overrides.userRole === 'string' ? overrides.userRole : 'owner';
	const base = {
		...createReadyAppShellRouteData({
			orgId,
			orgName,
			userId: 'user-1',
			role: userRole === 'member' ? 'member' : 'owner'
		}),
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
				hydration: emptyDashboardHydration(orgId)
			}
		},
		viewerDay: { date: '2026-10-19', timeZone: 'UTC' },
		summary: {
			trainingSummary: {
				stats: {
					total: 0,
					current: 0,
					expired: 0,
					warningOrange: 0,
					warningYellow: 0,
					notCompleted: 0,
					notRequired: 0
				},
				expiredByType: [],
				dueSoonByType: [],
				expiredPersonnelCount: 0,
				missingPersonnelCount: 0,
				groupDelinquencies: []
			},
			ictlSummary: null,
			onboardingTrainingCompletions: [],
			onboardingPersonnelIds: []
		}
	};

	return {
		...base,
		...overrides
	};
}

function renderRoute(data: ReturnType<typeof makePageData>) {
	const view = render(DashboardRoute, { props: { data: data as never } });
	return { rerender: (next: ReturnType<typeof makePageData>) => view.rerender({ data: next as never }) };
}

describe('dashboard page', () => {
	it('does not request disabled setup support for an owner, including after Organization navigation', async () => {
		const fetchMock = vi.fn().mockRejectedValue(new Error('Disabled setup must not be requested'));
		vi.stubGlobal('fetch', fetchMock);
		const view = renderRoute(makePageData());
		await waitFor(() => expect(document.title).toContain('Test Unit'));
		expect(fetchMock).not.toHaveBeenCalled();

		await view.rerender(makePageData({ orgId: 'org-2', orgName: 'Second Unit' }));
		await waitFor(() => expect(document.title).toContain('Second Unit'));
		expect(fetchMock).not.toHaveBeenCalled();
		expect(screen.queryByRole('progressbar', { name: 'Workspace setup progress' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Retry checklist' })).toBeNull();
	});
	it('holds its skeleton while the workspace streams and leaves a rejection to the layout load error', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		let reject!: (reason: Error) => void;
		const pending = new Promise((_, rejectPromise) => {
			reject = rejectPromise;
		});
		renderRoute(makePageData({ dashboard: { data: pending } }));
		expect(screen.getByRole('status').textContent).toBe('Loading Dashboard');

		reject(new Error('Source unavailable'));

		expect((await screen.findByRole('alert')).textContent).toContain('Unable to load Dashboard');
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('keeps the Dashboard on screen instead of its skeleton while a workspace refresh streams', async () => {
		const view = renderRoute(makePageData());
		await waitFor(() => expect(screen.getByRole('region', { name: 'Readiness' })).toBeTruthy());

		await view.rerender(makePageData({ dashboard: { data: new Promise(() => {}) } }));

		expect(screen.getByRole('region', { name: 'Readiness' }).getAttribute('aria-busy')).toBe('false');
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('still builds the Dashboard after a rejected summary and offers one Retry', async () => {
		const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
		let reject!: (reason: Error) => void;
		const pending = new Promise((_, rejectPromise) => {
			reject = rejectPromise;
		});
		renderRoute(makePageData({ summary: pending }));
		expect(autoShowWhatsNew).not.toHaveBeenCalled();

		reject(new Error('Source unavailable'));

		await waitFor(() => expect(autoShowWhatsNew).toHaveBeenCalled());
		expect(screen.getByRole('region', { name: 'Readiness' })).toBeTruthy();
		expect(screen.getByText(/Needs you is incomplete/)).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Retry Dashboard' }));
		expect(reload).toHaveBeenCalledOnce();
	});

	it('keeps the last summary through a background refresh, including one that fails, but not across Organizations', async () => {
		const view = renderRoute(makePageData());
		await waitFor(() => expect(screen.queryByRole('status')).toBeNull());

		let reject!: (reason: Error) => void;
		const refresh = new Promise((_, rejectPromise) => {
			reject = rejectPromise;
		});
		await view.rerender(makePageData({ summary: refresh }));
		expect(screen.queryByRole('status')).toBeNull();
		expect(screen.getByRole('region', { name: 'Readiness' }).getAttribute('aria-busy')).toBe('false');
		expect(screen.getByRole('heading', { level: 3, name: 'Training' })).toBeTruthy();
		reject(new Error('Summary unavailable'));
		await refresh.catch(() => {});
		await tick();
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.queryByRole('status')).toBeNull();

		await view.rerender(makePageData({ orgId: 'org-2', orgName: 'Second Unit', summary: new Promise(() => {}) }));
		expect(screen.getByRole('status').textContent).toBe('Loading Dashboard');
	});
});
