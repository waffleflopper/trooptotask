export type DayNumber = number & { readonly __brand: 'DayNumber' };

export const DAY_MS = 86_400_000;
export const VIEWER_DAY_DRIFT_FROM_UTC = 1;
const THURSDAY = 4;
const WEEKDAY_OF_DAY_NUMBER_ZERO = THURSDAY;

export function toDayNumber(dateKey: string): DayNumber {
	const [year, month, day] = dateKey.split('-').map(Number);
	const date = new Date(0);
	// `Date.UTC` would read the years 0 to 99 as 1900 to 1999.
	date.setUTCFullYear(year, month - 1, day);
	return (date.getTime() / DAY_MS) as DayNumber;
}

/** `YYYY-MM-DD`. A year past 9999 keeps its sign and six digits (`+010000-01-01`), which `toDayNumber` reads back. */
export function fromDayNumber(day: number): string {
	return new Date(day * DAY_MS).toISOString().split('T')[0];
}

export function addDays(dateKey: string, days: number): string {
	return fromDayNumber(toDayNumber(dateKey) + days);
}

export function daysBetween(from: string, to: string): number {
	return toDayNumber(to) - toDayNumber(from);
}

export interface DayWindow {
	readonly key: string;
	readonly start: DayNumber;
	readonly days: number;
}

export function dayWindow(firstDateKey: string, days: number): DayWindow {
	return { key: `${firstDateKey}+${days}`, start: toDayNumber(firstDateKey), days };
}

export function weekdayOfDayNumber(day: number): number {
	return (((day + WEEKDAY_OF_DAY_NUMBER_ZERO) % 7) + 7) % 7;
}

export function mondayOf(dateKey: string): string {
	const day = toDayNumber(dateKey);
	return fromDayNumber(day - ((weekdayOfDayNumber(day) + 6) % 7));
}
