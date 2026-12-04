import type { CalendarCatalogPersistence, SavedSpecialDay } from './contracts';

export interface SpecialDayRange {
	rangeStart: string;
	rangeEnd: string;
}

export async function listSpecialDaysInRange(
	catalogs: Pick<CalendarCatalogPersistence, 'listSpecialDays'>,
	range: SpecialDayRange
): Promise<SavedSpecialDay[]> {
	return catalogs.listSpecialDays(range);
}

export function listSpecialDays(
	catalogs: Pick<CalendarCatalogPersistence, 'listSpecialDays'>
): Promise<SavedSpecialDay[]> {
	return catalogs.listSpecialDays();
}
