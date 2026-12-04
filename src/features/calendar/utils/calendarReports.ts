import type { Group, GroupRow, Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry, StatusType, AssignmentType, DailyAssignment } from '$features/calendar/contracts';
import { buildGroupTree, comparePersonnelByRankThenName, groupRows } from '$features/personnel/contracts';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

function expandDateRange(entryStart: string, entryEnd: string, reportStart: string, reportEnd: string): string[] {
	const start = clampDate(entryStart, reportStart, reportEnd);
	const end = clampDate(entryEnd, reportStart, reportEnd);
	const dates: string[] = [];
	const current = new Date(start + 'T00:00:00');
	const endDate = new Date(end + 'T00:00:00');
	while (current <= endDate) {
		dates.push(
			`${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`
		);
		current.setDate(current.getDate() + 1);
	}
	return dates;
}

function clampDate(date: string, min: string, max: string): string {
	if (date < min) return min;
	if (date > max) return max;
	return date;
}

export function allDatesInRange(startDate: string, endDate: string): string[] {
	return expandDateRange(startDate, endDate, startDate, endDate);
}

function sortByRank(personnel: Personnel[]): Personnel[] {
	return [...personnel].sort(comparePersonnelByRankThenName);
}

function buildAvailabilityEntryDateIndex(
	entries: AvailabilityEntry[],
	startDate: string,
	endDate: string
): {
	getFirstEntry: (personnelId: string, date: string) => AvailabilityEntry | undefined;
	hasEntry: (personnelId: string, date: string) => boolean;
} {
	const entryByPersonnelDate = new Map<string, AvailabilityEntry>();

	for (const entry of entries) {
		if (entry.endDate < startDate || entry.startDate > endDate) {
			continue;
		}
		const dates = expandDateRange(entry.startDate, entry.endDate, startDate, endDate);
		for (const date of dates) {
			const key = `${entry.personnelId}:${date}`;
			if (!entryByPersonnelDate.has(key)) {
				entryByPersonnelDate.set(key, entry);
			}
		}
	}

	return {
		getFirstEntry: (personnelId, date) => entryByPersonnelDate.get(`${personnelId}:${date}`),
		hasEntry: (personnelId, date) => entryByPersonnelDate.has(`${personnelId}:${date}`)
	};
}

export interface AwayPerson {
	person: Personnel;
	statusTypeId: string;
	statusName: string;
	statusColor: string;
	returnDate: string | null;
}

export interface ForecastDay {
	date: string;
	totalPersonnel: number;
	unavailableCount: number;
	availableCount: number;
	availablePercent: number;
	unavailablePersonnel: AwayPerson[];
	awayByStatus: { statusTypeId: string; count: number }[];
}

export interface AvailabilityForecastResult {
	days: ForecastDay[];
}

function nextDay(date: string): string {
	return fromDayNumber(toDayNumber(date) + 1);
}

function lastAwayDay(first: AvailabilityEntry, personEntries: readonly AvailabilityEntry[]): string {
	let end = first.endDate;
	for (let extended = true; extended; ) {
		const limit = nextDay(end);
		const follow = personEntries.find((entry) => entry.endDate > end && entry.startDate <= limit);
		extended = follow !== undefined;
		if (follow) end = follow.endDate;
	}
	return end;
}

export function computeAvailabilityForecast(
	personnel: Personnel[],
	entries: AvailabilityEntry[],
	statusTypes: StatusType[],
	startDate: string,
	endDate: string
): AvailabilityForecastResult {
	const statusMap = new Map(statusTypes.map((s) => [s.id, s]));
	const statusOrder = new Map(statusTypes.map((s, index) => [s.id, index]));
	const dates = allDatesInRange(startDate, endDate);
	const total = personnel.length;
	const availabilityIndex = buildAvailabilityEntryDateIndex(entries, startDate, endDate);
	const entriesByPerson = new Map<string, AvailabilityEntry[]>();
	for (const entry of entries) {
		const list = entriesByPerson.get(entry.personnelId);
		if (list) list.push(entry);
		else entriesByPerson.set(entry.personnelId, [entry]);
	}
	const returnDates = new Map<AvailabilityEntry, string | null>();
	const returnDateOf = (entry: AvailabilityEntry): string | null => {
		let returnDate = returnDates.get(entry);
		if (returnDate === undefined) {
			const lastDay = lastAwayDay(entry, entriesByPerson.get(entry.personnelId) ?? [entry]);
			returnDate = lastDay >= endDate ? null : nextDay(lastDay);
			returnDates.set(entry, returnDate);
		}
		return returnDate;
	};

	const days: ForecastDay[] = dates.map((dateStr) => {
		const unavailablePersonnel: ForecastDay['unavailablePersonnel'] = [];
		const countByStatus = new Map<string, number>();

		for (const person of personnel) {
			const activeEntry = availabilityIndex.getFirstEntry(person.id, dateStr);
			if (activeEntry) {
				const st = statusMap.get(activeEntry.statusTypeId);
				unavailablePersonnel.push({
					person,
					statusTypeId: activeEntry.statusTypeId,
					statusName: st?.name ?? 'Unknown',
					statusColor: st?.color ?? '#999',
					returnDate: returnDateOf(activeEntry)
				});
				countByStatus.set(activeEntry.statusTypeId, (countByStatus.get(activeEntry.statusTypeId) ?? 0) + 1);
			}
		}

		const unavailableCount = unavailablePersonnel.length;
		const availableCount = total - unavailableCount;

		return {
			date: dateStr,
			totalPersonnel: total,
			unavailableCount,
			availableCount,
			availablePercent: total > 0 ? Math.round((availableCount / total) * 100) : 100,
			unavailablePersonnel,
			awayByStatus: [...countByStatus]
				.map(([statusTypeId, count]) => ({ statusTypeId, count }))
				.sort((a, b) => (statusOrder.get(a.statusTypeId) ?? Infinity) - (statusOrder.get(b.statusTypeId) ?? Infinity))
		};
	});

	return { days };
}

export interface ReadinessCell {
	date: string;
	totalPersonnel: number;
	availableCount: number;
	availablePercent: number;
}

export interface ReadinessGroupRow {
	groupId: string;
	groupName: string;
	level: number;
	subtotal: boolean;
	cells: ReadinessCell[];
}

export function readinessTone(cell: ReadinessCell): 'success' | 'warning' | 'destructive' {
	const atLeast = (percent: number) => cell.availableCount * 100 >= percent * cell.totalPersonnel;
	if (atLeast(80)) return 'success';
	if (atLeast(50)) return 'warning';
	return 'destructive';
}

export interface ReadinessGroupSet {
	top: ReadinessGroupRow;
	below: ReadinessGroupRow[];
}

export interface GroupReadinessResult {
	groups: ReadinessGroupRow[];
	sets: ReadinessGroupSet[];
	dates: string[];
}

export function computeGroupReadiness(
	personnel: Personnel[],
	entries: AvailabilityEntry[],
	groups: readonly Group[],
	selectedRootIds: ReadonlySet<string>,
	startDate: string,
	endDate: string,
	includeUnassigned = false
): GroupReadinessResult {
	const dates = allDatesInRange(startDate, endDate);
	const availabilityIndex = buildAvailabilityEntryDateIndex(entries, startDate, endDate);
	const tree = buildGroupTree(groups);
	const selected = (groupId: string | null) =>
		groupId !== null && [...selectedRootIds].some((rootId) => tree.contains(rootId, groupId));

	const readinessRow = (
		row: Omit<ReadinessGroupRow, 'cells'> & { items: readonly Personnel[] }
	): ReadinessGroupRow => ({
		groupId: row.groupId,
		groupName: row.groupName,
		level: row.level,
		subtotal: row.subtotal,
		cells: dates.map((date): ReadinessCell => {
			const total = row.items.length;
			const availableCount = row.items.filter((person) => !availabilityIndex.hasEntry(person.id, date)).length;
			return {
				date,
				totalPersonnel: total,
				availableCount,
				availablePercent: total > 0 ? Math.round((availableCount / total) * 100) : 100
			};
		})
	});
	const fromGroupRow = (row: GroupRow<Personnel>) => readinessRow({ ...row, groupId: row.key, groupName: row.label });

	const unassigned = includeUnassigned ? personnel.filter((person) => !tree.node(person.groupId ?? '')) : [];

	const exact = groups
		.filter((group) => selected(group.id))
		.map((group) =>
			readinessRow({
				groupId: group.id,
				groupName: group.name,
				level: tree.node(group.id)?.level ?? 0,
				subtotal: false,
				items: personnel.filter((person) => person.groupId === group.id)
			})
		);
	if (unassigned.length > 0) {
		exact.push(
			readinessRow({ groupId: 'unassigned', groupName: 'Unassigned', level: 0, subtotal: false, items: unassigned })
		);
	}

	const inSelection = personnel.filter((person) => selected(person.groupId) || unassigned.includes(person));
	const setsByRoot = new Map(
		groupRows(tree, inSelection, (person) => person.groupId, true).map((set) => [set.top.key, set])
	);
	const sets = tree.roots
		.filter((root) => selectedRootIds.has(root.id))
		.map((root): ReadinessGroupSet => {
			const set = setsByRoot.get(root.id);
			return {
				top: set
					? fromGroupRow(set.top)
					: readinessRow({ groupId: root.id, groupName: tree.label(root.id), level: 0, subtotal: false, items: [] }),
				below: set?.below.map(fromGroupRow) ?? []
			};
		});
	const unassignedSet = setsByRoot.get('unassigned');
	if (unassignedSet) sets.push({ top: fromGroupRow(unassignedSet.top), below: [] });

	return { groups: exact, sets, dates };
}
