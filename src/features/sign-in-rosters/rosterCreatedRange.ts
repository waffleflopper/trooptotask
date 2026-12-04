import { parseDate } from '$lib/utils/dates';

export function rosterCreatedRange(dateFrom: string, dateTo: string): { createdFrom?: string; createdBefore?: string } {
	const range: { createdFrom?: string; createdBefore?: string } = {};
	if (dateFrom) range.createdFrom = parseDate(dateFrom).toISOString();
	if (dateTo) {
		const nextDay = parseDate(dateTo);
		nextDay.setDate(nextDay.getDate() + 1);
		range.createdBefore = nextDay.toISOString();
	}
	return range;
}
