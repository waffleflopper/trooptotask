import { isDateOnly } from '$lib/utils/dates';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

export const LENS_IDS = ['availability', 'time-away', 'assignment-load'] as const;
export type LensId = (typeof LENS_IDS)[number];

export const SPAN_DAYS = [14, 30, 60, 90] as const;
export type SpanDays = (typeof SPAN_DAYS)[number];

export type SpanDirection = 'ahead' | 'back';

export interface LensSpan {
	direction: SpanDirection;
	defaultDays: SpanDays;
}

export type SpanOf = (lens: LensId) => LensSpan;

export interface ReportQuery {
	lens: LensId;
	days: SpanDays;
	start: string | null;
}

const DEFAULT_LENS: LensId = LENS_IDS[0];

export function parseReportQuery(params: Pick<URLSearchParams, 'get'>, spanOf: SpanOf): ReportQuery {
	const lens = LENS_IDS.find((id) => id === params.get('lens')) ?? DEFAULT_LENS;
	const days = SPAN_DAYS.find((value) => String(value) === params.get('days')) ?? spanOf(lens).defaultDays;
	const start = params.get('start');
	return { lens, days, start: isDateOnly(start) ? start : null };
}

function currentSpanStart(span: LensSpan, days: SpanDays, today: string | null): string | null {
	if (today === null) return null;
	return span.direction === 'ahead' ? today : fromDayNumber(toDayNumber(today) - days);
}

export function serializeReportQuery(query: ReportQuery, today: string | null, span: LensSpan): string {
	const params = new URLSearchParams();
	if (query.lens !== DEFAULT_LENS) params.set('lens', query.lens);
	if (query.days !== span.defaultDays) params.set('days', String(query.days));
	if (query.start !== null && query.start !== currentSpanStart(span, query.days, today)) {
		params.set('start', query.start);
	}
	return params.toString();
}

export function switchLens(query: ReportQuery, target: LensId, spanOf: SpanOf): ReportQuery {
	const to = spanOf(target);
	return spanOf(query.lens).direction === to.direction
		? { ...query, lens: target }
		: { lens: target, days: to.defaultDays, start: null };
}

export interface ReportRange {
	start: string;
	end: string;
}

export function reportRange(query: ReportQuery, today: string | null, span: LensSpan): ReportRange | null {
	const start = query.start ?? currentSpanStart(span, query.days, today);
	if (start === null) return null;
	return { start, end: fromDayNumber(toDayNumber(start) + query.days - 1) };
}

export function extendRange(range: ReportRange, days: number): ReportRange {
	return { start: range.start, end: fromDayNumber(toDayNumber(range.end) + days) };
}

export function shiftReportStart(
	range: ReportRange,
	days: SpanDays,
	direction: -1 | 1,
	span: LensSpan,
	today: string | null
): string | null {
	const shifted = fromDayNumber(toDayNumber(range.start) + direction * days);
	if (direction === -1 || span.direction === 'ahead') return shifted;
	const current = currentSpanStart(span, days, today);
	if (current === null || range.start >= current) return null;
	return shifted < current ? shifted : current;
}

export function resizeSpan(
	query: ReportQuery,
	range: ReportRange | null,
	days: SpanDays,
	span: LensSpan,
	today: string | null
): ReportQuery {
	if (query.start === null || range === null || span.direction === 'ahead') return { ...query, days };
	const start = fromDayNumber(toDayNumber(range.end) - days + 1);
	const current = currentSpanStart(span, days, today);
	return { ...query, days, start: current !== null && start >= current ? null : start };
}

export function isOffCurrentSpan(query: ReportQuery, today: string | null, span: LensSpan): boolean {
	return query.start !== null && query.start !== currentSpanStart(span, query.days, today);
}

export function currentSpanLabel(span: LensSpan): string {
	return span.direction === 'ahead' ? 'Today' : 'Latest';
}
