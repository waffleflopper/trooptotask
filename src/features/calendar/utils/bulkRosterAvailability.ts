import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import { availabilityEntryLabel } from './availabilityLabels';
import type { BulkAddOverlap } from './availabilityMutation';
import { layoutBars } from '$lib/components/patterns/calendar-bars';
import type { CalendarBarLayout, CalendarSpan } from '$features/calendar/utils/calendarBars';
import { DAY_MS, dayWindow, toDayNumber, type DayWindow } from '$lib/utils/dayNumber';

export const MAX_STRIP_DAYS = 31;

export interface RosterDayHeading {
	readonly key: string;
	readonly weekday: string;
	readonly day: number;
	readonly label: string;
}

export interface BulkRosterAvailabilityRow {
	readonly kind: 'available' | 'overlap' | 'already-on-status';
	readonly blocked: boolean;
	readonly hint: string | null;
	readonly bars: CalendarBarLayout | null;
}

export interface BulkRosterAvailability {
	readonly window: DayWindow | null;
	readonly headings: readonly RosterDayHeading[];
	readonly rows: ReadonlyMap<string, BulkRosterAvailabilityRow>;
}

const AVAILABLE_ROW: BulkRosterAvailabilityRow = {
	kind: 'available',
	blocked: false,
	hint: null,
	bars: null
};

const WEEKDAY_FORMAT = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
	weekday: 'long',
	day: 'numeric',
	month: 'long',
	timeZone: 'UTC'
});

export function rosterAvailabilityRow(availability: BulkRosterAvailability, personnelId: string) {
	return availability.rows.get(personnelId) ?? AVAILABLE_ROW;
}

function headingFor(dayNumber: number): RosterDayHeading {
	const date = new Date(dayNumber * DAY_MS);
	return {
		key: String(dayNumber),
		weekday: WEEKDAY_FORMAT.format(date).charAt(0),
		day: date.getUTCDate(),
		label: DATE_FORMAT.format(date)
	};
}

function hintFor(overlap: BulkAddOverlap, labelOf: (entry: AvailabilityEntry) => string): string {
	const others = overlap.otherStatus.map(labelOf).join(', ');
	if (overlap.kind === 'overlap') return `${others} overlaps`;
	const same = `Already on ${overlap.sameStatus.map(labelOf).join(', ')}`;
	return others ? `${same} · ${others} overlaps` : same;
}

export function projectBulkRosterAvailability(input: {
	overlaps: ReadonlyMap<string, BulkAddOverlap>;
	statusTypes: readonly StatusType[];
	range: { rangeStart: string; rangeEnd: string } | null;
}): BulkRosterAvailability {
	const { overlaps, statusTypes, range } = input;
	const first = range ? toDayNumber(range.rangeStart) : 0;
	const days = range ? toDayNumber(range.rangeEnd) - first + 1 : 0;
	const window = range && days >= 1 && days <= MAX_STRIP_DAYS ? dayWindow(range.rangeStart, days) : null;

	const statuses = new Map(statusTypes.map((status) => [status.id, status]));
	const statusNames = new Map(statusTypes.map((status) => [status.id, status.name]));
	const labelOf = (entry: AvailabilityEntry) => availabilityEntryLabel(entry, statusNames);

	const rows = new Map<string, BulkRosterAvailabilityRow>();
	for (const [personnelId, overlap] of overlaps) {
		let bars: CalendarBarLayout | null = null;
		if (window) {
			const spans: CalendarSpan[] = [];
			for (const entry of [...overlap.sameStatus, ...overlap.otherStatus]) {
				const status = statuses.get(entry.statusTypeId);
				if (status) {
					spans.push({ entry, status, start: toDayNumber(entry.startDate), end: toDayNumber(entry.endDate) });
				}
			}
			bars = layoutBars(spans, window, { view: 'month', showStatusText: false });
		}
		rows.set(personnelId, {
			kind: overlap.kind,
			blocked: overlap.kind === 'already-on-status',
			hint: hintFor(overlap, labelOf),
			bars
		});
	}

	const headings = window ? Array.from({ length: window.days }, (_, at) => headingFor(window.start + at)) : [];
	return { window, headings, rows };
}
