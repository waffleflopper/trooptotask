import type { Group, Personnel } from '$features/personnel/contracts';
import type {
	AssignmentType,
	AvailabilityEntry,
	DailyAssignment,
	SpecialDay,
	StatusType
} from '$features/calendar/contracts';
import type { DashboardPageData } from '../contracts';

export interface DashboardInputs {
	today: string;
	timeZone: string;
	forecastDays: readonly string[];
	personnel: readonly Personnel[];
	availability: readonly AvailabilityEntry[];
	statusTypes: readonly StatusType[];
	groups: readonly Group[];
	assignmentTypes: readonly AssignmentType[];
	assignments: readonly DailyAssignment[];
	specialDays: readonly SpecialDay[];
	page: DashboardPageData;
}
