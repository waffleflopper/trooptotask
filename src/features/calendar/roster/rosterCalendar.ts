import type { AssignmentType } from '$features/calendar/contracts';
import { weekdayOfDayNumber, type DayNumber } from '$lib/utils/dayNumber';
import type { TrackId, WeekendMode } from './rosterTypes';

const TRACKS: Record<WeekendMode, readonly TrackId[]> = {
	same: ['all'],
	separate: ['weekday', 'weekend'],
	none: ['weekday']
};

export function tracksOf(mode: WeekendMode): readonly TrackId[] {
	return TRACKS[mode];
}

export function trackOf(mode: WeekendMode, day: DayNumber, holidays: ReadonlySet<number>): TrackId | null {
	if (mode === 'same') return 'all';
	const weekday = weekdayOfDayNumber(day);
	const weekendOrHoliday = weekday === 0 || weekday === 6 || holidays.has(day);
	if (!weekendOrHoliday) return 'weekday';
	return mode === 'separate' ? 'weekend' : null;
}

export function takesDutyOn(
	type: Pick<AssignmentType, 'assignTo' | 'weekendMode'>,
	day: DayNumber,
	holidays: ReadonlySet<number>
): boolean {
	return type.assignTo !== 'personnel' || trackOf(type.weekendMode, day, holidays) !== null;
}
