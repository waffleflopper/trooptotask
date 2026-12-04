import { calendarStore } from '$features/calendar';
import { parseDate } from '$lib/utils/dates';

export function openCalendarAt(day: string): void {
	calendarStore.goToDay(parseDate(day));
}
