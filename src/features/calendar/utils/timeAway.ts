import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import {
	buildGroupTree,
	comparePersonnelByRankThenName,
	groupRows,
	type Group,
	type Personnel
} from '$features/personnel/contracts';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

export const NEXT_OUT_WINDOW_DAYS = 60;

export interface TimeAwayInput {
	personnel: Personnel[];
	entries: AvailabilityEntry[];
	statusTypes: readonly StatusType[];
	awayStatusTypeIds: ReadonlySet<string>;
	groups: readonly Group[];
	showSubGroups: boolean;
	startDate: string;
	endDate: string;
}

export interface StatusDays {
	statusTypeId: string;
	days: number;
}

export interface NextOut {
	statusTypeId: string;
	date: string;
	ongoing: boolean;
}

export interface PersonTimeAway {
	person: Personnel;
	totalDays: number;
	byStatus: StatusDays[];
	nextOut: NextOut | null;
	departsAgain: string | null;
}

export interface GroupTimeAway {
	key: string;
	label: string;
	level: number;
	people: number;
	totalDays: number;
	perPerson: number;
	byStatus: { statusTypeId: string; perPerson: number }[];
}

export interface GroupTimeAwaySet {
	top: GroupTimeAway;
	below: GroupTimeAway[];
}

export interface StatusShare {
	statusTypeId: string;
	days: number;
	share: number;
}

export interface TimeAwayReport {
	spanDays: number;
	peopleCount: number;
	personDays: number;
	awayDays: number;
	awayShare: number;
	averagePerPerson: number;
	neverAway: number;
	byStatus: StatusShare[];
	groups: GroupTimeAwaySet[];
	people: PersonTimeAway[];
}

const nextDay = (date: string): string => fromDayNumber(toDayNumber(date) + 1);
const previousDay = (date: string): string => fromDayNumber(toDayNumber(date) - 1);

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * An overlapped day belongs to the entry that began first. Entries that began together go to the status listed
 * first in Status types, then to the lower id, so the split never depends on the order entries arrive in.
 */
function personTimeAway(
	person: Personnel,
	unordered: readonly AvailabilityEntry[],
	startDate: string,
	endDate: string,
	statusOrder: ReadonlyMap<string, number>
): PersonTimeAway {
	const rank = (entry: AvailabilityEntry) => statusOrder.get(entry.statusTypeId) ?? Infinity;
	const entries = unordered.toSorted(
		(a, b) =>
			compareText(a.startDate, b.startDate) ||
			(rank(a) === rank(b) ? 0 : rank(a) < rank(b) ? -1 : 1) ||
			compareText(a.id, b.id)
	);
	const start = toDayNumber(startDate);
	const end = toDayNumber(endDate);
	const seen = new Set<number>();
	const days = new Map<string, number>();

	for (const entry of entries) {
		if (entry.endDate >= startDate && entry.startDate <= endDate) {
			const first = Math.max(toDayNumber(entry.startDate), start);
			const last = Math.min(toDayNumber(entry.endDate), end);
			for (let day = first; day <= last; day++) {
				if (seen.has(day)) continue;
				seen.add(day);
				days.set(entry.statusTypeId, (days.get(entry.statusTypeId) ?? 0) + 1);
			}
		}
	}

	const awayOn = (date: string) => entries.some((entry) => entry.startDate <= date && date <= entry.endDate);
	const dayAfterSpan = nextDay(endDate);
	const continuing = awayOn(endDate)
		? entries.find((entry) => entry.startDate <= dayAfterSpan && dayAfterSpan <= entry.endDate)
		: undefined;
	const departure = entries
		.filter((entry) => entry.startDate > endDate && !awayOn(previousDay(entry.startDate)))
		.reduce<AvailabilityEntry | null>(
			(first, entry) => (first && first.startDate <= entry.startDate ? first : entry),
			null
		);
	const nextOut: NextOut | null = continuing
		? { statusTypeId: continuing.statusTypeId, date: dayAfterSpan, ongoing: true }
		: departure && { statusTypeId: departure.statusTypeId, date: departure.startDate, ongoing: false };

	return {
		person,
		totalDays: seen.size,
		byStatus: [...days]
			.map(([statusTypeId, count]) => ({ statusTypeId, days: count }))
			.sort((a, b) => (statusOrder.get(a.statusTypeId) ?? Infinity) - (statusOrder.get(b.statusTypeId) ?? Infinity)),
		nextOut,
		departsAgain: departure?.startDate ?? null
	};
}

function groupTimeAway(
	row: { key: string; label: string; level: number; items: Personnel[] },
	byPerson: ReadonlyMap<string, PersonTimeAway>,
	statusOrder: ReadonlyMap<string, number>
): GroupTimeAway {
	const people = row.items.length;
	const days = new Map<string, number>();
	let totalDays = 0;
	for (const item of row.items) {
		for (const status of byPerson.get(item.id)?.byStatus ?? []) {
			days.set(status.statusTypeId, (days.get(status.statusTypeId) ?? 0) + status.days);
			totalDays += status.days;
		}
	}
	return {
		key: row.key,
		label: row.label,
		level: row.level,
		people,
		totalDays,
		perPerson: people > 0 ? totalDays / people : 0,
		byStatus: [...days]
			.map(([statusTypeId, count]) => ({ statusTypeId, perPerson: count / people }))
			.sort((a, b) => (statusOrder.get(a.statusTypeId) ?? Infinity) - (statusOrder.get(b.statusTypeId) ?? Infinity))
	};
}

export function computeTimeAway(input: TimeAwayInput): TimeAwayReport {
	const { personnel, startDate, endDate } = input;
	const statusOrder = new Map(input.statusTypes.map((status, index) => [status.id, index]));
	const spanDays = toDayNumber(endDate) - toDayNumber(startDate) + 1;

	const entriesByPerson = new Map<string, AvailabilityEntry[]>();
	for (const entry of input.entries) {
		if (!input.awayStatusTypeIds.has(entry.statusTypeId)) continue;
		const list = entriesByPerson.get(entry.personnelId);
		if (list) list.push(entry);
		else entriesByPerson.set(entry.personnelId, [entry]);
	}

	const people = [...personnel]
		.sort(comparePersonnelByRankThenName)
		.map((person) => personTimeAway(person, entriesByPerson.get(person.id) ?? [], startDate, endDate, statusOrder));
	const byPerson = new Map(people.map((entry) => [entry.person.id, entry]));

	const awayDays = people.reduce((sum, entry) => sum + entry.totalDays, 0);
	const personDays = people.length * spanDays;
	const statusDays = new Map<string, number>();
	for (const entry of people) {
		for (const status of entry.byStatus) {
			statusDays.set(status.statusTypeId, (statusDays.get(status.statusTypeId) ?? 0) + status.days);
		}
	}

	const tree = buildGroupTree(input.groups);
	const groups = groupRows(tree, personnel, (person) => person.groupId, input.showSubGroups).map(
		(set): GroupTimeAwaySet => ({
			top: groupTimeAway(set.top, byPerson, statusOrder),
			below: set.below.map((row) => groupTimeAway(row, byPerson, statusOrder))
		})
	);

	return {
		spanDays,
		peopleCount: people.length,
		personDays,
		awayDays,
		awayShare: personDays > 0 ? awayDays / personDays : 0,
		averagePerPerson: people.length > 0 ? awayDays / people.length : 0,
		neverAway: people.filter((entry) => entry.totalDays === 0).length,
		byStatus: [...statusDays]
			.map(([statusTypeId, days]) => ({ statusTypeId, days, share: days / awayDays }))
			.sort(
				(a, b) =>
					b.days - a.days ||
					(statusOrder.get(a.statusTypeId) ?? Infinity) - (statusOrder.get(b.statusTypeId) ?? Infinity)
			),
		groups,
		people
	};
}

export interface TimeAwaySummary {
	flagged: number;
	flaggedOutAgain: number;
	busiestGroup: GroupTimeAway | null;
}

export function summarizeTimeAway(report: TimeAwayReport, flagDays: number): TimeAwaySummary {
	const flagged = report.people.filter((entry) => entry.totalDays >= flagDays);
	const populated = report.groups.map((set) => set.top).filter((group) => group.people > 0);
	return {
		flagged: flagged.length,
		flaggedOutAgain: flagged.filter((entry) => entry.departsAgain !== null).length,
		busiestGroup:
			populated.length < 2
				? null
				: populated.reduce((busiest, group) => (group.perPerson > busiest.perPerson ? group : busiest))
	};
}

export type PersonOrder = 'most' | 'least';

export function rankPeople(people: readonly PersonTimeAway[], order: PersonOrder): PersonTimeAway[] {
	const sign = order === 'most' ? -1 : 1;
	return [...people].sort(
		(a, b) => sign * (a.totalDays - b.totalDays) || comparePersonnelByRankThenName(a.person, b.person)
	);
}

export const FLAG_CHOICES = [
	{ id: 'sixth', fraction: 1 / 6 },
	{ id: 'quarter', fraction: 1 / 4 },
	{ id: 'third', fraction: 1 / 3 },
	{ id: 'half', fraction: 1 / 2 }
] as const;
export type FlagChoiceId = (typeof FLAG_CHOICES)[number]['id'];
export const DEFAULT_FLAG_CHOICE: FlagChoiceId = 'third';

export function flagDays(spanDays: number, choice: FlagChoiceId): number {
	const fraction = FLAG_CHOICES.find((candidate) => candidate.id === choice)?.fraction ?? 1 / 3;
	return Math.max(1, Math.round(spanDays * fraction));
}

export function niceScale(max: number): { max: number; ticks: number[] } {
	if (!(max > 0)) return { max: 1, ticks: [0, 1] };
	let step = 1;
	for (let power = 1; ; power *= 10) {
		const found = [1, 2, 5].map((unit) => unit * power).find((candidate) => max / candidate <= 5);
		if (found !== undefined) {
			step = found;
			break;
		}
	}
	const top = Math.ceil(max / step) * step;
	return { max: top, ticks: Array.from({ length: top / step + 1 }, (_, index) => index * step) };
}
