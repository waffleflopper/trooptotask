import { invalidate } from '$app/navigation';
import { writeAddress } from '$lib/utils/addressWriter';

export function setEventPageState(state: App.PageState) {
	void writeAddress({ state });
}

export async function reloadCalendarEvents() {
	await invalidate('app:calendar-events', true);
}
