import type { DashboardWorkspaceHydration } from '$features/dashboard/contracts';

/** Hydration that leaves every Dashboard store empty for the Organization. */
export function emptyDashboardHydration(orgId: string): DashboardWorkspaceHydration {
	const range = { rangeStart: '2026-10-19', rangeEnd: '2026-11-01' };
	const empty = (key: string) => ({ snapshotKey: `${key}:${orgId}`, items: [] });
	return {
		orgId,
		confirmedChangesByTab: {},
		personnel: empty('personnel'),
		groups: empty('groups'),
		statusTypes: empty('status-types'),
		availabilityEntries: { snapshotKey: `availability:${orgId}`, items: [], range },
		calendarAssignments: { snapshotKey: `assignments:${orgId}`, items: { types: [], assignments: [] }, range },
		trainingTypes: empty('training-types'),
		pinnedGroups: empty('pinned')
	};
}
