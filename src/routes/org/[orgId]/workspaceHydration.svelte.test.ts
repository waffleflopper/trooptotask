import { describe, expect, it } from 'vitest';
import { createCalendarWorkspaceHydrator } from '$features/calendar/calendarWorkspaceHydration.svelte';
import { calendarStatusSnapshots, type CalendarWorkspaceResult } from '$features/calendar';
import {
	groupCatalogSnapshots,
	groupsStore,
	personnelRosterSnapshots,
	personnelStore,
	personnelWorkspaceHydrator,
	pinnedGroupsSnapshots,
	pinnedGroupsStore
} from '$features/personnel';
import type { Personnel } from '$features/personnel/contracts';
import { trainingWorkspaceHydrator } from '$features/training';
import { criticalTasksWorkspaceHydrator } from '$features/critical-tasks';

const OCTOBER = { rangeStart: '2026-10-01', rangeEnd: '2026-10-31' };

function hydrationWith(overrides: Partial<CalendarWorkspaceResult['hydration']>): CalendarWorkspaceResult['hydration'] {
	return {
		orgId: 'org-1',
		confirmedChangesByTab: {},
		personnel: { snapshotKey: 'personnel', items: [] },
		groups: { snapshotKey: 'groups', items: [] },
		statusTypes: { snapshotKey: 'status', items: [] },
		availabilityEntries: { snapshotKey: 'availability', items: [], range: OCTOBER },
		specialDays: { snapshotKey: 'special', items: [], range: OCTOBER },
		calendarAssignments: { snapshotKey: 'assignments', items: { types: [], assignments: [] }, range: OCTOBER },
		pinnedGroups: { snapshotKey: 'pins', items: [] },
		...overrides
	};
}

describe('Shared workspace lane navigation', () => {
	it.each(['Training', 'Critical Tasks', 'Personnel'] as const)(
		'restores the admitted Calendar roster after visiting denied %s and returning with the same snapshot',
		async (deniedLane) => {
			const calendar = createCalendarWorkspaceHydrator();
			const hydration = hydrationWith({
				personnel: { snapshotKey: 'allowed-roster', items: [{ id: 'p1' } as Personnel] },
				groups: {
					snapshotKey: 'allowed-groups',
					items: [{ id: 'alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const }]
				},
				pinnedGroups: { snapshotKey: 'allowed-pins', items: ['Alpha'] }
			});
			await calendar.hydrate(hydration);
			expect(personnelStore.items.map((person) => person.id)).toEqual(['p1']);

			if (deniedLane === 'Training') trainingWorkspaceHydrator.restrict();
			else if (deniedLane === 'Critical Tasks') criticalTasksWorkspaceHydrator.restrict();
			else
				personnelWorkspaceHydrator.restrict({
					personnelStore: personnelRosterSnapshots,
					groupsStore: groupCatalogSnapshots,
					pinnedGroupsStore: pinnedGroupsSnapshots,
					statusTypesStore: calendarStatusSnapshots
				});

			await calendar.hydrate(hydration);
			expect(personnelStore.items.map((person) => person.id)).toEqual(['p1']);
			expect(groupsStore.items.map((group) => group.name)).toEqual(['Alpha']);
			expect(pinnedGroupsStore.list).toEqual(['Alpha']);
		}
	);
});
