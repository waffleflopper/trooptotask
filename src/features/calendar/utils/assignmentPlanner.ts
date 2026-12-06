import { personFullName } from '$lib/domain/personName';
import type { AssignmentType, DailyAssignment, SpecialDay, StatusType } from '$features/calendar/contracts';
import type { Group, Personnel } from '$features/personnel/contracts';
import { formatDate, getMonthDates, isWeekend, parseDate } from '$lib/utils/dates';
import { fromDayNumber, mondayOf, toDayNumber } from '$lib/utils/dayNumber';
import { takesDutyOn } from '$features/calendar/roster/rosterCalendar';
import { availabilityEntryLabel } from './availabilityLabels';
import { assignmentSlotKey } from './calendarIndexes';
import { coveringLabel, type DutyAvailabilityIndex, type DutyConflicts } from './dutyReadModel';
import { effectLabel, type RosterView } from './plannerRosters';

export type QuickFillDays = 'weekdays' | 'weekends' | 'all';

export interface AssignmentWrite {
	date: string;
	assignmentTypeId: string;
	assigneeId: string;
}

export interface PlannerAssignee {
	readonly id: string;
	readonly prefix: string | null;
	readonly name: string;
	readonly fullName: string;
}

export interface PlannerConflict {
	readonly typeId: string;
	readonly typeName: string;
	readonly dateKey: string;
	readonly dateLabel: string;
	readonly assignee: PlannerAssignee;
	readonly reason: string;
}

export interface PlannerCell {
	readonly typeId: string;
	readonly dateKey: string;
	readonly assignee: PlannerAssignee | null;
	readonly conflict: PlannerConflict | null;
}

export interface PlannerColumn {
	readonly type: AssignmentType;
	readonly filledDays: number;
	readonly totalDays: number;
}

export interface PlannerRow {
	readonly dateKey: string;
	readonly dateLabel: string;
	readonly day: number;
	readonly weekday: string;
	readonly weekend: boolean;
	readonly today: boolean;
	readonly past: boolean;
	readonly specialDayName: string | null;
	readonly cells: readonly PlannerCell[];
}

export interface PlannerTable {
	readonly columns: readonly PlannerColumn[];
	readonly rows: readonly PlannerRow[];
	readonly conflicts: readonly PlannerConflict[];
}

const DATE_LABEL = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short' });

export function buildPlannerTable(input: {
	anchor: Date;
	todayKey: string;
	columns: readonly AssignmentType[];
	assignmentsBySlot: ReadonlyMap<string, DailyAssignment>;
	conflicts: DutyConflicts;
	rosters?: ReadonlyMap<string, Pick<RosterView, 'covered' | 'conflicts'>>;
	personnel: readonly Personnel[];
	groups: readonly Group[];
	specialDays: readonly SpecialDay[];
	statusTypes: readonly StatusType[];
}): PlannerTable {
	const personById = new Map(input.personnel.map((person) => [person.id, person]));
	const groupById = new Map(input.groups.map((group) => [group.id, group]));
	const statusName = new Map(input.statusTypes.map((status) => [status.id, status.name]));
	const typeById = new Map(input.columns.map((type) => [type.id, type]));

	const specialDayNames = new Map<string, string[]>();
	for (const day of input.specialDays) {
		specialDayNames.set(day.date, [...(specialDayNames.get(day.date) ?? []), day.name]);
	}

	function assigneeFor(type: AssignmentType, assigneeId: string): PlannerAssignee {
		if (type.assignTo === 'group') {
			const name = groupById.get(assigneeId)?.name ?? 'Missing group';
			return { id: assigneeId, prefix: null, name, fullName: name };
		}
		const person = personById.get(assigneeId);
		if (!person)
			return { id: assigneeId, prefix: null, name: 'Outside roster', fullName: 'Someone outside your roster' };
		return {
			id: assigneeId,
			prefix: person.rank,
			name: person.lastName,
			fullName: personFullName(person)
		};
	}

	function presentConflict(type: AssignmentType, date: string, assigneeId: string, reason: string): PlannerConflict {
		return {
			typeId: type.id,
			typeName: type.name,
			dateKey: date,
			dateLabel: DATE_LABEL.format(parseDate(date)),
			assignee: assigneeFor(type, assigneeId),
			reason
		};
	}

	const isCurrentAssignee = (slot: string, personId: string) =>
		input.assignmentsBySlot.get(slot)?.assigneeId === personId;

	const rosters = input.rosters ?? new Map<string, Pick<RosterView, 'covered' | 'conflicts'>>();
	const conflicts: PlannerConflict[] = [];
	for (const item of input.conflicts.items) {
		const type = typeById.get(item.assignment.assignmentTypeId);
		const { date, assigneeId } = item.assignment;
		if (!type || rosters.get(type.id)?.covered.has(date)) continue;
		const reason = item.entries.map((entry) => availabilityEntryLabel(entry, statusName)).join('; ');
		conflicts.push(presentConflict(type, date, assigneeId, reason));
	}
	for (const [typeId, roster] of rosters) {
		const type = typeById.get(typeId);
		if (!type) continue;
		for (const item of roster.conflicts) {
			if (!isCurrentAssignee(assignmentSlotKey(item.date, typeId), item.personId)) continue;
			conflicts.push(presentConflict(type, item.date, item.personId, effectLabel(item)));
		}
	}
	const monthKeys = new Set(getMonthDates(input.anchor.getFullYear(), input.anchor.getMonth()).map(formatDate));
	const dutiesByPersonDay = new Map<string, DailyAssignment[]>();
	for (const assignment of input.assignmentsBySlot.values()) {
		if (typeById.get(assignment.assignmentTypeId)?.assignTo !== 'personnel' || !monthKeys.has(assignment.date))
			continue;
		const key = `${assignment.date}|${assignment.assigneeId}`;
		dutiesByPersonDay.set(key, [...(dutiesByPersonDay.get(key) ?? []), assignment]);
	}
	for (const duties of dutiesByPersonDay.values()) {
		for (const duty of duties) {
			const others = duties
				.filter((other) => other !== duty)
				.map((other) => `${typeById.get(other.assignmentTypeId)!.name} (D)`);
			if (!others.length || rosters.get(duty.assignmentTypeId)?.covered.has(duty.date)) continue;
			const type = typeById.get(duty.assignmentTypeId)!;
			const at = conflicts.findIndex((conflict) => conflict.typeId === type.id && conflict.dateKey === duty.date);
			if (at < 0) conflicts.push(presentConflict(type, duty.date, duty.assigneeId, others.join('; ')));
			else conflicts[at] = { ...conflicts[at], reason: [conflicts[at].reason, ...others].join('; ') };
		}
	}
	const columnOrder = new Map(input.columns.map((type, index) => [type.id, index]));
	conflicts.sort(
		(a, b) => a.dateKey.localeCompare(b.dateKey) || (columnOrder.get(a.typeId) ?? 0) - (columnOrder.get(b.typeId) ?? 0)
	);
	const conflictBySlot = new Map(
		conflicts.map((conflict) => [assignmentSlotKey(conflict.dateKey, conflict.typeId), conflict])
	);

	const filled = new Map(input.columns.map((type) => [type.id, 0]));
	const dates = getMonthDates(input.anchor.getFullYear(), input.anchor.getMonth());
	const rows = dates.map((date): PlannerRow => {
		const dateKey = formatDate(date);
		const cells = input.columns.map((type): PlannerCell => {
			const slot = assignmentSlotKey(dateKey, type.id);
			const assignment = input.assignmentsBySlot.get(slot);
			if (assignment) filled.set(type.id, (filled.get(type.id) ?? 0) + 1);
			return {
				typeId: type.id,
				dateKey,
				assignee: assignment ? assigneeFor(type, assignment.assigneeId) : null,
				conflict: conflictBySlot.get(slot) ?? null
			};
		});
		return {
			dateKey,
			dateLabel: DATE_LABEL.format(date),
			day: date.getDate(),
			weekday: WEEKDAY.format(date),
			weekend: isWeekend(date),
			today: dateKey === input.todayKey,
			past: dateKey < input.todayKey,
			specialDayName: specialDayNames.get(dateKey)?.join(' / ') ?? null,
			cells
		};
	});

	return {
		columns: input.columns.map((type) => ({ type, filledDays: filled.get(type.id) ?? 0, totalDays: dates.length })),
		rows,
		conflicts
	};
}

export function buildQuickFillBatch(input: {
	anchor: Date;
	typeId: string;
	assigneeId: string;
	days: QuickFillDays;
	onlyOpenDays: boolean;
	assignmentsBySlot: ReadonlyMap<string, DailyAssignment>;
}): AssignmentWrite[] {
	return getMonthDates(input.anchor.getFullYear(), input.anchor.getMonth())
		.filter((date) => {
			const weekend = isWeekend(date);
			return input.days === 'all' || (input.days === 'weekends' ? weekend : !weekend);
		})
		.map(formatDate)
		.filter((dateKey) => !input.onlyOpenDays || !input.assignmentsBySlot.has(assignmentSlotKey(dateKey, input.typeId)))
		.map((dateKey) => ({ date: dateKey, assignmentTypeId: input.typeId, assigneeId: input.assigneeId }));
}

export type CopySpan = { kind: 'month' } | { kind: 'week'; weekStart: string };

export type CopySkipReason = 'missing-day' | 'no-duty' | 'off-roster' | 'excused' | 'unavailable';

export interface CopySkip {
	readonly typeId: string;
	readonly sourceDate: string;
	readonly targetDate: string | null;
	readonly assigneeId: string;
	readonly reason: CopySkipReason;
	readonly detail?: string;
}

export interface CopyPlan {
	readonly writes: AssignmentWrite[];
	readonly skips: readonly CopySkip[];
	readonly filled: number;
}

export const MAX_COPY_WRITES = 1000;

export function monthWeekStarts(anchor: Date): string[] {
	const dates = getMonthDates(anchor.getFullYear(), anchor.getMonth()).map(formatDate);
	const starts = new Set(dates.map(mondayOf));
	return [...starts];
}

export function buildCopyPlan(input: {
	anchor: Date;
	span: CopySpan;
	columns: readonly AssignmentType[];
	assignmentsBySlot: ReadonlyMap<string, DailyAssignment>;
	availabilityByPerson: DutyAvailabilityIndex;
	personnelIds: ReadonlySet<string>;
	statusTypes: readonly StatusType[];
	specialDays: readonly SpecialDay[];
}): CopyPlan {
	const year = input.anchor.getFullYear();
	const month = input.anchor.getMonth();
	const monthKeys = getMonthDates(year, month).map(formatDate);
	const inMonth = new Set(monthKeys);

	const { span } = input;
	const pairs: { sourceDate: string; targetDate: string | null }[] =
		span.kind === 'week'
			? Array.from({ length: 7 }, (_, offset) => fromDayNumber(toDayNumber(span.weekStart) + offset))
					.filter((targetDate) => inMonth.has(targetDate))
					.map((targetDate) => ({ sourceDate: fromDayNumber(toDayNumber(targetDate) - 7), targetDate }))
			: getMonthDates(year, month - 1)
					.map(formatDate)
					.map((sourceDate) => {
						const targetDate = `${monthKeys[0].slice(0, 8)}${sourceDate.slice(8)}`;
						return { sourceDate, targetDate: inMonth.has(targetDate) ? targetDate : null };
					});

	const holidays = new Set(input.specialDays.map((day) => toDayNumber(day.date)));
	const excusal = (type: AssignmentType, assigneeId: string) =>
		type.assignTo === 'personnel' ? type.excusals.find(({ personId }) => personId === assigneeId) : undefined;
	const statusName = new Map(input.statusTypes.map((status) => [status.id, status.name]));
	const writes: AssignmentWrite[] = [];
	const skips: CopySkip[] = [];
	let filled = 0;

	for (const { sourceDate, targetDate } of pairs) {
		for (const type of input.columns) {
			const assigneeId = input.assignmentsBySlot.get(assignmentSlotKey(sourceDate, type.id))?.assigneeId;
			if (!assigneeId) continue;
			const skip = (reason: CopySkipReason, detail?: string) =>
				skips.push({ typeId: type.id, sourceDate, targetDate, assigneeId, reason, ...(detail && { detail }) });
			if (targetDate === null) {
				skip('missing-day');
			} else if (input.assignmentsBySlot.has(assignmentSlotKey(targetDate, type.id))) {
				filled++;
			} else if (!takesDutyOn(type, toDayNumber(targetDate), holidays)) {
				skip('no-duty');
			} else if (type.assignTo === 'personnel' && !input.personnelIds.has(assigneeId)) {
				skip('off-roster');
			} else if (excusal(type, assigneeId)) {
				skip('excused', excusal(type, assigneeId)!.reason);
			} else {
				const unavailable =
					type.assignTo === 'personnel'
						? coveringLabel(input.availabilityByPerson.get(assigneeId), targetDate, statusName)
						: undefined;
				if (unavailable) skip('unavailable', unavailable);
				else writes.push({ date: targetDate, assignmentTypeId: type.id, assigneeId });
			}
		}
	}

	const columnOrder = new Map(input.columns.map((type, index) => [type.id, index]));
	skips.sort(
		(a, b) =>
			(a.targetDate ?? a.sourceDate).localeCompare(b.targetDate ?? b.sourceDate) ||
			columnOrder.get(a.typeId)! - columnOrder.get(b.typeId)!
	);
	return { writes, skips, filled };
}
