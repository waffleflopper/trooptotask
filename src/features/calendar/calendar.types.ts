import type { ConfirmedChangesByTab } from '$lib/utils/laneSnapshot';
import type { DatedLaneSnapshot, LaneSnapshot } from '$lib/utils/laneSnapshot';
import type { Personnel } from '$features/personnel/contracts';
import type {
	AssignmentType,
	AvailabilityEntry,
	CalendarDateRange,
	SpecialDay,
	StatusType,
	DailyAssignment
} from '$features/calendar/contracts';
import type { Group } from '$features/personnel/contracts';
import type { CalendarProjectionRead } from '$features/calendar/projection/calendarProjection';

export interface CalendarBootstrap {
	rangeStart: string;
	rangeEnd: string;
	availabilityRange: CalendarDateRange;
	availabilityEntries: AvailabilityEntry[] | Promise<AvailabilityEntry[]>;
	specialDays: SpecialDay[] | Promise<SpecialDay[]>;
	specialDaysRange: CalendarDateRange;
	assignmentTypes: AssignmentType[];
	dailyAssignments: DailyAssignment[] | Promise<DailyAssignment[]>;
	pinnedGroups: string[];
	personnel: Personnel[];
	groups: Group[];
	statusTypes: StatusType[];
	activeOnboardingPersonnelIds: string[];
	lossWarningWindowDays: number | null;
	projection?: CalendarProjectionRead | Promise<CalendarProjectionRead>;
}

export interface CalendarRangeData {
	rangeStart: string;
	rangeEnd: string;
	availabilityEntries?: AvailabilityEntry[];
	specialDays?: SpecialDay[];
	dailyAssignments?: DailyAssignment[];
	projection?: CalendarProjectionRead;
}

export interface CalendarWorkspaceData {
	rangeStart?: string;
	rangeEnd?: string;
	availabilityRange?: CalendarDateRange;
	personnel: Personnel[];
	allPersonnel?: Personnel[];
	activeOnboardingPersonnelIds?: string[];
	lossWarningWindowDays?: number | null;
}

export const CALENDAR_WORKSPACE_LANE_KEY = 'calendar' as const;

export interface CalendarAssignmentsHydrationItems {
	types: AssignmentType[];
	assignments: DailyAssignment[];
}

export interface CalendarWorkspaceHydration {
	orgId: string;
	confirmedChangesByTab: ConfirmedChangesByTab;
	personnel: LaneSnapshot<Personnel[]>;
	groups: LaneSnapshot<Group[]>;
	statusTypes: LaneSnapshot<StatusType[]>;
	availabilityEntries: DatedLaneSnapshot<AvailabilityEntry[]>;
	specialDays: DatedLaneSnapshot<SpecialDay[]>;
	calendarAssignments: DatedLaneSnapshot<CalendarAssignmentsHydrationItems>;
	pinnedGroups: LaneSnapshot<string[]>;
}

export interface CalendarWorkspaceResult {
	laneKey: typeof CALENDAR_WORKSPACE_LANE_KEY;
	data: CalendarBootstrap;
	hydration: CalendarWorkspaceHydration;
}

export interface CalendarWorkspaceRestricted {
	laneKey: typeof CALENDAR_WORKSPACE_LANE_KEY;
	access: 'restricted';
}

export interface CalendarWorkspaceRouteData {
	[CALENDAR_WORKSPACE_LANE_KEY]: { data: Promise<CalendarWorkspaceResult | CalendarWorkspaceRestricted> };
}

export interface PersonnelCalendarWindow extends CalendarDateRange {
	availability: AvailabilityEntry[];
	statusTypes: StatusType[];
	assignments: DailyAssignment[];
	assignmentTypes: AssignmentType[];
	specialDays: SpecialDay[];
}
