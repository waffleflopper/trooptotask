import type { CalendarBootstrap, CalendarWorkspaceResult } from '$features/calendar';

type Rows = Partial<
	Pick<
		CalendarBootstrap,
		'personnel' | 'groups' | 'statusTypes' | 'availabilityEntries' | 'specialDays' | 'assignmentTypes'
	>
> & { dailyAssignments?: Awaited<CalendarBootstrap['dailyAssignments']> };

/** A Calendar workspace whose stores hold exactly these rows over the range. */
export function calendarWorkspace(
	orgId: string,
	rows: Rows = {},
	range = { rangeStart: '2026-01-01', rangeEnd: '2026-05-31' }
): CalendarWorkspaceResult {
	const {
		personnel = [],
		groups = [],
		statusTypes = [],
		availabilityEntries = [],
		specialDays = [],
		assignmentTypes = [],
		dailyAssignments = []
	} = rows;
	return {
		laneKey: 'calendar',
		data: {
			...range,
			availabilityRange: range,
			availabilityEntries,
			specialDays,
			specialDaysRange: range,
			assignmentTypes,
			dailyAssignments,
			pinnedGroups: [],
			personnel,
			groups,
			statusTypes,
			activeOnboardingPersonnelIds: [],
			lossWarningWindowDays: 180
		},
		hydration: {
			orgId,
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel', items: personnel },
			groups: { snapshotKey: 'groups', items: groups },
			statusTypes: { snapshotKey: 'status-types', items: statusTypes },
			availabilityEntries: { snapshotKey: 'availability', items: availabilityEntries, range },
			specialDays: { snapshotKey: 'special-days', items: specialDays, range },
			calendarAssignments: {
				snapshotKey: 'assignments',
				items: { types: assignmentTypes, assignments: dailyAssignments },
				range
			},
			pinnedGroups: { snapshotKey: 'pinned', items: [] }
		}
	};
}
