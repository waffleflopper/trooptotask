// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { AssignmentType, AvailabilityEntry, DailyAssignment, SpecialDay } from './contracts';
import type { CalendarWorkspaceHydration } from './calendar.types';
import { calendarWorkspaceLane } from './calendarWorkspaceLane';
import { availabilityStore } from './stores/availability.svelte';
import { dailyAssignmentsStore } from './stores/dailyAssignments.svelte';
import { specialDaysStore } from './stores/specialDays.svelte';

const MAY = { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' };

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()?.();
	for (const target of Object.values(calendarWorkspaceLane)) target.unload();
});

function showCalendar(hydration: CalendarWorkspaceHydration) {
	const shell = { org: { id: hydration.orgId } };
	let workspace!: LaneWorkspace<{ hydration: CalendarWorkspaceHydration }>;
	cleanups.push(
		$effect.root(() => {
			workspace = new LaneWorkspace({ source: () => ({ hydration }), shell: () => shell, lane: calendarWorkspaceLane });
		})
	);
	flushSync();
	return workspace;
}

describe('Calendar workspace lane', () => {
	it('replaces dated rows only within the streamed range and keeps the rest', () => {
		const assignmentType = { id: 'at1', name: 'CQ' } as AssignmentType;
		const april = { id: 'av-april', personnelId: 'p1', startDate: '2026-04-01', endDate: '2026-04-01' };
		const may = { id: 'av-may', personnelId: 'p2', startDate: '2026-05-01', endDate: '2026-05-01' };
		const aprilDay = { id: 'sd-april', name: 'April', date: '2026-04-01' } as SpecialDay;
		const mayDay = { id: 'sd-may', name: 'May', date: '2026-05-01' } as SpecialDay;
		const duty = (id: string, date: string, assigneeId: string) =>
			({ id, date, assignmentTypeId: 'at1', assigneeId }) as DailyAssignment;
		const outside = duty('da-outside', '2026-04-30', 'p1');
		const incoming = duty('da-incoming', '2026-05-03', 'p2');
		availabilityStore.load([april as AvailabilityEntry, { ...may, id: 'av-gone' } as AvailabilityEntry], 'org-1');
		specialDaysStore.load([aprilDay, { ...mayDay, id: 'sd-gone' }], 'org-1');
		dailyAssignmentsStore.load([assignmentType], [outside, duty('da-gone', '2026-05-03', 'p1')], 'org-1');

		const workspace = showCalendar({
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel', items: [] },
			groups: { snapshotKey: 'groups', items: [] },
			statusTypes: { snapshotKey: 'status-types', items: [] },
			availabilityEntries: { snapshotKey: 'availability', items: [may as AvailabilityEntry], range: MAY },
			specialDays: { snapshotKey: 'special-days', items: [mayDay], range: MAY },
			calendarAssignments: {
				snapshotKey: 'assignments',
				items: { types: [assignmentType], assignments: [incoming] },
				range: MAY
			},
			pinnedGroups: { snapshotKey: 'pinned', items: [] }
		});

		expect(workspace.state.status).toBe('ready');
		expect(availabilityStore.items.map(({ id }) => id)).toEqual(['av-april', 'av-may']);
		expect(specialDaysStore.items.map(({ id }) => id)).toEqual(['sd-april', 'sd-may']);
		expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['da-outside', 'da-incoming']);
	});
});
