import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import { comparePersonnelByRankThenName, type Group, type Personnel } from '$features/personnel/contracts';
import {
	computeAvailabilityForecast,
	computeGroupReadiness,
	readinessTone,
	type AwayPerson,
	type ForecastDay,
	type GroupReadinessResult,
	type ReadinessCell
} from './calendarReports';

export interface AvailabilityBoardInput {
	personnel: Personnel[];
	entries: AvailabilityEntry[];
	statusTypes: StatusType[];
	awayStatusTypeIds: ReadonlySet<string>;
	groups: readonly Group[];
	selectedRootIds: ReadonlySet<string>;
	includeUnassigned: boolean;
	startDate: string;
	endDate: string;
}

export interface AvailabilityBoard {
	days: ForecastDay[];
	readiness: GroupReadinessResult;
	lowest: ForecastDay | null;
	daysUnderTarget: number;
	groupsUnderHalf: string[];
}

export function availableShare(cell: ReadinessCell): number {
	return cell.totalPersonnel > 0 ? cell.availableCount / cell.totalPersonnel : 1;
}

export function lowestCell<T extends ReadinessCell>(cells: readonly T[]): T | null {
	return cells.reduce<T | null>(
		(lowest, cell) => (lowest === null || availableShare(cell) < availableShare(lowest) ? cell : lowest),
		null
	);
}

export function computeAvailabilityBoard(input: AvailabilityBoardInput): AvailabilityBoard {
	const { personnel, statusTypes, startDate, endDate } = input;
	const entries = input.entries.filter((entry) => input.awayStatusTypeIds.has(entry.statusTypeId));
	const { days } = computeAvailabilityForecast(personnel, entries, statusTypes, startDate, endDate);
	const readiness = computeGroupReadiness(
		personnel,
		entries,
		input.groups,
		input.selectedRootIds,
		startDate,
		endDate,
		input.includeUnassigned
	);
	return {
		days,
		readiness,
		lowest: personnel.length > 0 ? lowestCell(days) : null,
		daysUnderTarget: days.filter((day) => readinessTone(day) !== 'success').length,
		groupsUnderHalf: readiness.sets
			.filter((set) => set.top.cells.some((cell) => readinessTone(cell) === 'destructive'))
			.map((set) => set.top.groupName)
	};
}

export function dayOnOrFirst(days: readonly ForecastDay[], date: string | null): ForecastDay | null {
	return days.find((day) => day.date === date) ?? days[0] ?? null;
}

export interface AwayCauses {
	top: { statusTypeId: string; count: number }[];
	otherCount: number;
}

export function dominantCauses(day: ForecastDay, limit = 2): AwayCauses {
	const ranked = [...day.awayByStatus].sort((a, b) => b.count - a.count);
	return {
		top: ranked.slice(0, limit),
		otherCount: ranked.slice(limit).reduce((sum, status) => sum + status.count, 0)
	};
}

export interface WhoIsOutGroup {
	statusTypeId: string;
	statusName: string;
	statusColor: string;
	statusTextColor: string;
	people: AwayPerson[];
	earliestReturn: string | null;
	latestReturn: string | null;
}

export function groupWhoIsOut(day: ForecastDay, statusTypes: readonly StatusType[]): WhoIsOutGroup[] {
	const byId = new Map(statusTypes.map((status) => [status.id, status]));
	return day.awayByStatus
		.map((away, order) => ({ ...away, order }))
		.sort((a, b) => b.count - a.count || a.order - b.order)
		.map(({ statusTypeId }): WhoIsOutGroup => {
			const people = day.unavailablePersonnel
				.filter((away) => away.statusTypeId === statusTypeId)
				.sort((a, b) => comparePersonnelByRankThenName(a.person, b.person));
			const returns = people.flatMap((away) => (away.returnDate === null ? [] : [away.returnDate])).sort();
			const status = byId.get(statusTypeId);
			return {
				statusTypeId,
				statusName: people[0]?.statusName ?? 'Unknown',
				statusColor: people[0]?.statusColor ?? '#999',
				statusTextColor: status?.textColor ?? '#ffffff',
				people,
				earliestReturn: returns[0] ?? null,
				latestReturn: returns.length === people.length ? returns[returns.length - 1] : null
			};
		});
}
