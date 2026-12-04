import { formatDayMonth, formatDayMonthYear } from '$lib/utils/dates';
import { fromDayNumber, toDayNumber, weekdayOfDayNumber } from '$lib/utils/dayNumber';
import type {
	Da6Cell,
	Da6Column,
	Da6PassedOver,
	Da6Remark,
	Da6Segment,
	DateKey,
	MonthKey,
	PersonRef,
	RosterCode,
	TrackId,
	WeekendMode
} from '../roster/rosterTypes';
import type { AssignmentType, StartingNumberInput, StartingNumbersState } from '../contracts';

export interface Da6Roster {
	readonly id: string;
	readonly name: string;
	readonly shortName: string;
}

export interface Da6Sheet {
	readonly formId: string;
	readonly from: DateKey;
	readonly to: DateKey | null;
	readonly segment: Da6Segment | null;
}

export interface Da6View {
	readonly rosters: readonly Da6Roster[];
	readonly roster: Da6Roster;
	readonly month: MonthKey;
	readonly today: DateKey;
	readonly sheets: readonly Da6Sheet[];
}

export interface Da6SetupForm {
	readonly id: string;
	readonly state: StartingNumbersState;
	readonly weekendMode: WeekendMode;
	readonly from: DateKey;
	readonly columns: readonly { readonly date: DateKey; readonly track: TrackId }[];
	readonly rows: readonly PersonRef[];
	readonly numbers: readonly StartingNumberInput[];
	readonly remarks: readonly Da6Remark[];
}

export interface Da6Setup {
	readonly roster: Da6Roster;
	readonly today: DateKey;
	readonly form: Da6SetupForm | null;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December'
];
const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DA6_DEPENDENCY = 'app:da6';

export function da6Href(orgUrlSegment: string, typeId: string, month?: MonthKey): string {
	const path = `/org/${orgUrlSegment}/calendar/rosters/${typeId}`;
	return month ? `${path}?month=${month}` : path;
}

export function calendarDa6Href(
	orgUrlSegment: string,
	types: readonly Pick<AssignmentType, 'id' | 'assignTo' | 'archivedAt' | 'sortOrder'>[],
	focusDay: Date
): string | null {
	let first: (typeof types)[number] | undefined;
	for (const type of types) {
		if (type.assignTo !== 'personnel' || type.archivedAt) continue;
		if (!first || type.sortOrder < first.sortOrder) first = type;
	}
	return first ? da6Href(orgUrlSegment, first.id, monthOfAnchor(focusDay)) : null;
}

export function da6BackLink(
	orgUrlSegment: string,
	canManageAssignments: boolean
): { href: string; label: 'Back to planner' | 'Back to calendar' } {
	const calendar = `/org/${orgUrlSegment}/calendar`;
	return canManageAssignments
		? { href: `${calendar}/assignments`, label: 'Back to planner' }
		: { href: calendar, label: 'Back to calendar' };
}

export function da6SetupHref(orgUrlSegment: string, typeId: string): string {
	return `${da6Href(orgUrlSegment, typeId)}?setup=1`;
}

export function parseMonth(value: string | null, today: DateKey): MonthKey {
	return value && MONTH.test(value) ? value : today.slice(0, 7);
}

export function lastDayOf(month: MonthKey): DateKey {
	const [year, value] = month.split('-').map(Number);
	return `${month}-${String(new Date(Date.UTC(year, value, 0)).getUTCDate()).padStart(2, '0')}`;
}

export function monthTitle(month: MonthKey): string {
	return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

export function monthAnchor(month: MonthKey): Date {
	return new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);
}

export function monthOfAnchor(anchor: Date): MonthKey {
	return `${anchor.getFullYear()}-${String(anchor.getMonth() + 1).padStart(2, '0')}`;
}

export function weekdayLetter(date: DateKey): string {
	return WEEKDAY_LETTERS[weekdayOfDayNumber(toDayNumber(date))];
}

export function weekdayShort(date: DateKey): string {
	return WEEKDAY_SHORT[weekdayOfDayNumber(toDayNumber(date))];
}

export function addDays(date: DateKey, days: number): DateKey {
	return fromDayNumber(toDayNumber(date) + days);
}

export function dayOfMonth(date: DateKey): number {
	return Number(date.slice(8, 10));
}

export function headerDate(date: DateKey): string {
	return formatDayMonthYear(date);
}

export function fullName(person: PersonRef): string {
	return [person.rank, person.lastName].filter(Boolean).join(' ');
}

const CODE_PHRASE: Record<RosterCode, string> = {
	A: 'away',
	D: 'on other duty',
	U: 'unavailable'
};

export function cellDescription(cell: Da6Cell): string {
	if (cell === null) return 'Not on the roster';
	if (cell.kind === 'count') return `${cell.count}`;
	if (cell.kind === 'detail') return `${cell.when === 'served' ? 'Pulled duty' : 'Planned duty'} at ${cell.count}`;
	if (cell.kind === 'away') return `A, away (${cell.reason}), count holds at ${cell.count}`;
	return `${cell.code}${cell.count}, ${CODE_PHRASE[cell.code]} (${cell.reason}), count runs`;
}

export function cellLabel(cell: Exclude<Da6Cell, null>): string {
	if (cell.kind === 'away') return 'A';
	if (cell.kind === 'code') return `${cell.code}${cell.count}`;
	return `${cell.count}`;
}

const LEFT_CAUSE = { archived: 'archived', unmatched: 'no longer matches who pulls this duty' } as const;
const JOINED_CAUSE = {
	joined: 'new to the unit',
	matched: 'now matches who pulls this duty',
	reactivated: 'back from the archive'
} as const;

export function remarkText(remark: Da6Remark, sheetFrom: DateKey): string {
	const who = fullName(remark.who);
	switch (remark.kind) {
		case 'excused': {
			const from = remark.from > sheetFrom ? ` from ${formatDayMonth(remark.from)}` : '';
			const through = remark.through ? ` through ${formatDayMonth(remark.through)}` : '';
			return `${who} omitted${from}${through}. Excused: ${remark.reason}.`;
		}
		case 'left':
			return `${who} left the roster ${formatDayMonth(remark.on)}, ${LEFT_CAUSE[remark.cause]}. The row stays for this month.`;
		case 'joined':
			return `${who} joined the roster ${formatDayMonth(remark.on)}, ${JOINED_CAUSE[remark.cause]}, and starts at the foot of the form.`;
		case 'swapped': {
			const first =
				remark.on.slice(0, 7) === remark.other.slice(0, 7) ? String(dayOfMonth(remark.on)) : formatDayMonth(remark.on);
			return `${who} and ${fullName(remark.with)} exchanged ${first} and ${formatDayMonth(remark.other)}. Numbers as published.`;
		}
		case 'outside':
			return `${who} pulled duty ${formatDayMonth(remark.date)} from outside the roster. It still counts as a detail day for everyone here.`;
	}
}

export interface Da6DayRef {
	readonly sheet: number;
	readonly column: number;
}

export function defaultDay(sheets: readonly Da6Sheet[], today: DateKey): Da6DayRef | null {
	let fallback: Da6DayRef | null = null;
	for (const [sheet, { segment }] of sheets.entries()) {
		for (const [column, { date }] of (segment?.columns ?? []).entries()) {
			if (date === today) return { sheet, column };
			if (date < today || fallback === null) fallback = { sheet, column };
		}
	}
	return fallback;
}

function list(items: readonly string[]): string {
	if (items.length <= 1) return items.join('');
	return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function because(person: Da6PassedOver): string {
	return `${person.lastName} is ${CODE_PHRASE[person.code]} (${person.reason})`;
}

export function workedExample(segment: Da6Segment, index: number): string {
	const { pick, heldBy } = segment.columns[index];
	const swap = heldBy
		? `${fullName(pick)} stands this day in a swap with ${fullName(heldBy)}, who stays counted for it. `
		: '';
	return swap + pickExplanation(segment, index);
}

function pickExplanation(segment: Da6Segment, index: number): string {
	const column: Da6Column = segment.columns[index];
	const { passedOver, rulePick } = column;
	const pick = column.heldBy ?? column.pick;
	const row = segment.rows.findIndex((person) => person.personId === pick.personId);
	const pickCell = segment.cells[row]?.[index];
	const count = pickCell ? pickCell.count : null;
	const at = count === null ? '' : ` at ${count}`;

	if (row < 0) {
		const byRule = rulePick ? ` By the rule it would have gone to ${fullName(rulePick)}.` : '';
		return `Assigned by hand to ${fullName(pick)}, who is not on this roster.${byRule} The detail still counts, so everyone available gets one more and nobody starts over.`;
	}
	if (rulePick) {
		return `Assigned by hand to ${fullName(pick)}${at}. By the rule it would have gone to ${fullName(rulePick)}. A hand-assigned day still counts, so ${pick.lastName} starts over.`;
	}
	if (passedOver.some((person) => person.personId === pick.personId)) {
		return `Nobody on the roster could pull this day. It went to ${fullName(pick)} by hand. Everyone available gets one more, and ${pick.lastName} starts over.`;
	}
	if (passedOver.length) {
		const sitting = passedOver.every((person) => person.count === count)
			? `${list([...passedOver, pick].map(fullName))} ${passedOver.length === 1 ? 'both' : 'all'} sit at ${count}.`
			: `${list(passedOver.map((person) => `${fullName(person)} sits at ${person.count}`))}, ahead of ${fullName(pick)}${at}.`;
		const after = passedOver.map((person) => {
			if (person.code !== 'A') return `${person.lastName}'s count keeps running.`;
			const next = segment.columns.findIndex(
				(candidate, later) =>
					later > index &&
					(candidate.heldBy ?? candidate.pick).personId === person.personId &&
					candidate.rulePick === null
			);
			return next < 0
				? `${person.lastName} holds at ${person.count}.`
				: `${person.lastName} holds at ${person.count} and goes first after returning, on ${formatDayMonth(segment.columns[next].date)}.`;
		});
		return [sitting, `${list(passedOver.map(because))}, so ${pick.lastName} pulls it.`, ...after].join(' ');
	}
	const tied = segment.rows.filter(
		(person, rowIndex) =>
			person.personId !== pick.personId &&
			segment.cells[rowIndex][index]?.kind === 'count' &&
			segment.cells[rowIndex][index]?.count === count
	);
	const highest = `${fullName(pick)} has the highest number${at}, so ${pick.lastName} pulls it.`;
	if (!tied.length) return highest;
	const names = [pick, ...tied];
	const sitting =
		names.length > 3 ? `All ${names.length}` : `${list(names.map(fullName))} ${names.length === 2 ? 'both' : 'all'}`;
	return `${sitting} sit${at}. ${pick.lastName} is higher on the form, so ${pick.lastName} pulls it.`;
}
