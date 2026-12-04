import type { CalendarAvailabilityPersistence, SavedAvailabilityEntry } from './contracts';

export interface AvailabilityRangeInput {
	rangeStart: string;
	rangeEnd: string;
	personnelId?: string;
	personnelIds?: string[];
	orderByEndDate?: boolean;
}

export async function listAvailabilityEntries(
	ctx: { calendarAvailability: Pick<CalendarAvailabilityPersistence, 'listOverlapping'> },
	input: AvailabilityRangeInput
): Promise<SavedAvailabilityEntry[]> {
	return ctx.calendarAvailability.listOverlapping(input);
}

export async function listPersonnelAvailabilityHistory(
	ctx: { calendarAvailability: Pick<CalendarAvailabilityPersistence, 'listPersonnelHistory'> },
	personnelId: string
): Promise<SavedAvailabilityEntry[]> {
	return ctx.calendarAvailability.listPersonnelHistory(personnelId);
}
