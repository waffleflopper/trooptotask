import { parseDate } from '$lib/utils/dates';
import { addDays } from '$lib/utils/dayNumber';

/** Each day starts where the viewer's local day begins, so the filter for D ends exactly where the filter for D+1 starts. */
export function rosterCreatedRange(dateFrom: string, dateTo: string): { createdFrom?: string; createdBefore?: string } {
	const range: { createdFrom?: string; createdBefore?: string } = {};
	if (dateFrom) range.createdFrom = parseDate(dateFrom).toISOString();
	if (dateTo) range.createdBefore = parseDate(addDays(dateTo, 1)).toISOString();
	return range;
}
