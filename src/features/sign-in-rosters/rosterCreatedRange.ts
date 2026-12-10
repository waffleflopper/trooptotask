import { parseDate } from '$lib/utils/dates';
import { addDays } from '$lib/utils/dayNumber';

export function rosterCreatedRange(dateFrom: string, dateTo: string): { createdFrom?: string; createdBefore?: string } {
	const range: { createdFrom?: string; createdBefore?: string } = {};
	if (dateFrom) range.createdFrom = parseDate(dateFrom).toISOString();
	if (dateTo) range.createdBefore = parseDate(addDays(dateTo, 1)).toISOString();
	return range;
}
