import {
	addMonths,
	endOfMonth,
	formatDate,
	formatDayMonth,
	formatDayMonthYear,
	getMonthDates,
	getMonthName,
	parseDate
} from '$lib/utils/dates';
import { fromDayNumber, mondayOf, toDayNumber, VIEWER_DAY_DRIFT_FROM_UTC } from '$lib/utils/dayNumber';

export interface CalendarBufferedRange {
	rangeStart: string;
	rangeEnd: string;
}

export type CalendarViewMode = 'agenda' | 'week' | 'month' | '3-month';

export const PHONE_WIDTH_QUERY = '(width < 641px)';

export function initialCalendarView(): CalendarViewMode {
	return typeof window !== 'undefined' && window.matchMedia?.(PHONE_WIDTH_QUERY).matches ? 'agenda' : 'month';
}

type PeriodSpan = { readonly unit: 'week' } | { readonly unit: 'months'; readonly count: number };

export interface CalendarPeriod {
	readonly start: Date;
	readonly title: string;
	readonly previousLabel: string;
	readonly nextLabel: string;
}

const WEEK: PeriodSpan = { unit: 'week' };

const PERIODS: Record<
	CalendarViewMode,
	{ readonly span: PeriodSpan } & Pick<CalendarPeriod, 'previousLabel' | 'nextLabel'>
> = {
	agenda: { span: WEEK, previousLabel: 'Previous week', nextLabel: 'Next week' },
	week: { span: WEEK, previousLabel: 'Previous week', nextLabel: 'Next week' },
	month: { span: { unit: 'months', count: 1 }, previousLabel: 'Previous month', nextLabel: 'Next month' },
	'3-month': { span: { unit: 'months', count: 3 }, previousLabel: 'Previous 3 months', nextLabel: 'Next 3 months' }
};

function monthTitle(date: Date): string {
	return `${getMonthName(date.getMonth())} ${date.getFullYear()}`;
}

function weekTitle(mondayKey: string, sundayKey: string): string {
	if (mondayKey.slice(0, 7) === sundayKey.slice(0, 7)) {
		return `${Number(mondayKey.slice(8))}–${formatDayMonthYear(sundayKey)}`;
	}
	if (mondayKey.slice(0, 4) === sundayKey.slice(0, 4)) {
		return `${formatDayMonth(mondayKey)} – ${formatDayMonthYear(sundayKey)}`;
	}
	return `${formatDayMonthYear(mondayKey)} – ${formatDayMonthYear(sundayKey)}`;
}

function visibleDays(anchor: Date, view: CalendarViewMode): { first: Date; last: Date } {
	const { span } = PERIODS[view];
	if (span.unit === 'week') {
		const [first] = weekDates(anchor);
		return { first, last: new Date(first.getFullYear(), first.getMonth(), first.getDate() + 6) };
	}
	return {
		first: new Date(anchor.getFullYear(), anchor.getMonth(), 1),
		last: endOfMonth(new Date(anchor.getFullYear(), anchor.getMonth() + span.count - 1, 1))
	};
}

export function calendarPeriod(anchor: Date, view: CalendarViewMode): CalendarPeriod {
	const { span, ...labels } = PERIODS[view];
	const { first, last } = visibleDays(anchor, view);
	if (span.unit === 'week') return { ...labels, start: first, title: weekTitle(formatDate(first), formatDate(last)) };
	const title = span.count === 1 ? monthTitle(first) : `${monthTitle(first)} – ${monthTitle(last)}`;
	return { ...labels, start: first, title };
}

export function shiftCalendarPeriod(anchor: Date, view: CalendarViewMode, direction: -1 | 1): Date {
	const { span } = PERIODS[view];
	if (span.unit === 'week') {
		return new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + direction * 7);
	}
	return new Date(anchor.getFullYear(), anchor.getMonth() + direction * span.count, 1);
}

export function weekDates(anchor: Date): Date[] {
	const monday = parseDate(mondayOf(formatDate(anchor)));
	return Array.from(
		{ length: 7 },
		(_, offset) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offset)
	);
}

export const MAX_CALENDAR_RANGE_DAYS = 366;

const TODAY_READ_BACK_DAYS = 90;

export const CALENDAR_RANGE_COLLECTIONS = ['availability', 'assignments', 'events'] as const;

export type CalendarRangeCollection = (typeof CALENDAR_RANGE_COLLECTIONS)[number];

export const DEFAULT_CALENDAR_RANGE_COLLECTIONS = ['availability', 'assignments'] as const;

type BaseCoverage = Required<Pick<CalendarCoverage, (typeof DEFAULT_CALENDAR_RANGE_COLLECTIONS)[number]>>;

export type CalendarCoverage = Partial<Record<CalendarRangeCollection, CalendarBufferedRange>>;

export interface CalendarRangeRequest extends CalendarBufferedRange {
	collections: CalendarRangeCollection[];
}

function coverageThrough(firstVisible: string, lastVisible: string, today: string): BaseCoverage {
	const readBackStart = shiftDate(firstVisible, -TODAY_READ_BACK_DAYS);
	const availabilityStart = today >= readBackStart && today < firstVisible ? today : firstVisible;
	return {
		availability: { rangeStart: availabilityStart, rangeEnd: lastVisible },
		assignments: { rangeStart: firstVisible, rangeEnd: lastVisible }
	};
}

export function calendarViewCoverage(
	anchor: Date,
	view: CalendarViewMode,
	today: string = formatDate(new Date())
): BaseCoverage {
	const { first, last } = visibleDays(anchor, view);
	if (PERIODS[view].span.unit !== 'week') return coverageThrough(formatDate(first), formatDate(last), today);
	const month = visibleDays(anchor, 'month');
	return coverageThrough(
		formatDate(first < month.first ? first : month.first),
		formatDate(last > month.last ? last : month.last),
		today
	);
}

export function longRangeDates(anchor: Date): Date[] {
	const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
	return [0, 1, 2].flatMap((offset) => {
		const month = addMonths(first, offset);
		return getMonthDates(month.getFullYear(), month.getMonth());
	});
}

export function initialCalendarCoverage(anchor: Date, serverToday: string): BaseCoverage {
	const firstVisible = formatDate(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
	const readBackStart = shiftDate(firstVisible, -TODAY_READ_BACK_DAYS);
	const viewerDays = Array.from({ length: 2 * VIEWER_DAY_DRIFT_FROM_UTC + 1 }, (_, index) =>
		shiftDate(serverToday, index - VIEWER_DAY_DRIFT_FROM_UTC)
	);
	return coverageThrough(
		firstVisible,
		formatDate(endOfMonth(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1))),
		viewerDays.find((day) => day >= readBackStart) ?? firstVisible
	);
}

function shiftDate(dateKey: string, days: number): string {
	return fromDayNumber(toDayNumber(dateKey) + days);
}

export function getCalendarRangeGaps(
	loaded: CalendarBufferedRange | null,
	requested: CalendarBufferedRange
): CalendarBufferedRange[] {
	if (!loaded || requested.rangeEnd < loaded.rangeStart || requested.rangeStart > loaded.rangeEnd) {
		return [requested];
	}

	const gaps: CalendarBufferedRange[] = [];
	if (requested.rangeStart < loaded.rangeStart) {
		gaps.push({ rangeStart: requested.rangeStart, rangeEnd: shiftDate(loaded.rangeStart, -1) });
	}
	if (requested.rangeEnd > loaded.rangeEnd) {
		gaps.push({ rangeStart: shiftDate(loaded.rangeEnd, 1), rangeEnd: requested.rangeEnd });
	}
	return gaps;
}

export function chunkCalendarReadRange(range: CalendarBufferedRange): CalendarBufferedRange[] {
	const last = toDayNumber(range.rangeEnd);
	const chunks: CalendarBufferedRange[] = [];
	for (let day: number = toDayNumber(range.rangeStart); day <= last; day += MAX_CALENDAR_RANGE_DAYS) {
		chunks.push({
			rangeStart: fromDayNumber(day),
			rangeEnd: fromDayNumber(Math.min(day + MAX_CALENDAR_RANGE_DAYS - 1, last))
		});
	}
	return chunks;
}

export function planCalendarRangeReads(loaded: CalendarCoverage, needed: CalendarCoverage): CalendarRangeRequest[] {
	let reads: CalendarRangeRequest[] = [];
	for (const collection of CALENDAR_RANGE_COLLECTIONS) {
		const range = needed[collection];
		if (!range) continue;
		for (const gap of getCalendarRangeGaps(loaded[collection] ?? null, range)) {
			const overlapping = reads.filter((read) => read.rangeStart <= gap.rangeEnd && gap.rangeStart <= read.rangeEnd);
			const merged = overlapping.reduce<CalendarRangeRequest>(
				(read, other) => ({
					rangeStart: other.rangeStart < read.rangeStart ? other.rangeStart : read.rangeStart,
					rangeEnd: other.rangeEnd > read.rangeEnd ? other.rangeEnd : read.rangeEnd,
					collections: CALENDAR_RANGE_COLLECTIONS.filter(
						(name) => read.collections.includes(name) || other.collections.includes(name)
					)
				}),
				{ ...gap, collections: [collection] }
			);
			const at = overlapping.length > 0 ? reads.indexOf(overlapping[0]) : reads.length;
			reads = reads.filter((read) => !overlapping.includes(read));
			reads.splice(at, 0, merged);
		}
	}
	return reads.flatMap(({ collections, ...span }) =>
		chunkCalendarReadRange(span).map((chunk) => ({ ...chunk, collections }))
	);
}

export function rangeCoversSpan(range: CalendarBufferedRange) {
	return (item: { startDate: string; endDate: string }) =>
		item.endDate >= range.rangeStart && item.startDate <= range.rangeEnd;
}

export function rangeCoversDate(range: CalendarBufferedRange) {
	return (item: { date: string }) => item.date >= range.rangeStart && item.date <= range.rangeEnd;
}
