// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { calendarAvailabilitySnapshots, calendarAvailabilitySource } from '$features/calendar';
import type { AvailabilityEntry } from '$features/calendar/contracts';
import { confirmedChangesSentNow } from '$lib/test-support/confirmedChangeCookies';
import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { DashboardWorkspaceHydration } from './contracts';
import { dashboardWorkspaceLane } from './dashboardWorkspaceLane';

const DASHBOARD_RANGE = { rangeStart: '2026-04-30', rangeEnd: '2026-05-15' };

type Source = { hydration: DashboardWorkspaceHydration } | Promise<{ hydration: DashboardWorkspaceHydration }>;

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()?.();
	for (const target of Object.values(dashboardWorkspaceLane)) target.unload();
	vi.unstubAllGlobals();
});

function dashboard(overrides: Partial<DashboardWorkspaceHydration> = {}): DashboardWorkspaceHydration {
	return {
		orgId: 'org-1',
		confirmedChangesByTab: confirmedChangesSentNow(),
		personnel: { snapshotKey: 'personnel', items: [] },
		groups: { snapshotKey: 'groups', items: [] },
		statusTypes: { snapshotKey: 'status-types', items: [] },
		availabilityEntries: { snapshotKey: 'availability', items: [], range: DASHBOARD_RANGE },
		calendarAssignments: { snapshotKey: 'assignments', items: { types: [], assignments: [] }, range: DASHBOARD_RANGE },
		trainingTypes: { snapshotKey: 'training-types', items: [] },
		pinnedGroups: { snapshotKey: 'pinned', items: [] },
		...overrides
	};
}

function showDashboard(hydration: DashboardWorkspaceHydration) {
	const shell = { org: { id: hydration.orgId } };
	let source = $state.raw<Source>({ hydration });
	let workspace!: LaneWorkspace<{ hydration: DashboardWorkspaceHydration }>;
	cleanups.push(
		$effect.root(() => {
			workspace = new LaneWorkspace({ source: () => source, shell: () => shell, lane: dashboardWorkspaceLane });
		})
	);
	flushSync();
	return {
		workspace,
		refresh(next: DashboardWorkspaceHydration) {
			source = { hydration: next };
			flushSync();
		}
	};
}

const entry = (id: string, personnelId: string, startDate: string, endDate: string) =>
	({ id, personnelId, statusTypeId: 'leave', startDate, endDate }) as AvailabilityEntry;

describe('Dashboard workspace lane', () => {
	it('drops a removed entry that continued an absence past the range, keeping unrelated later rows', () => {
		const deployment = entry('deployment', 'p1', '2026-05-10', '2026-05-20');
		const later = entry('later', 'p1', '2026-06-10', '2026-06-12');
		const otherPerson = entry('other', 'p2', '2026-05-21', '2026-05-23');
		calendarAvailabilitySnapshots.load(
			[deployment, entry('removed', 'p1', '2026-05-21', '2026-05-25'), later, otherPerson],
			'org-1'
		);

		showDashboard(
			dashboard({ availabilityEntries: { snapshotKey: 'continued', items: [deployment], range: DASHBOARD_RANGE } })
		);

		expect(calendarAvailabilitySource.items).toEqual([later, otherPerson, deployment]);
	});
});
