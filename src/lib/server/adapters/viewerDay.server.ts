import type { Cookies } from '@sveltejs/kit';
import { isTimeZone, localDateIn } from '$lib/utils/dates';
import { VIEWER_TIME_ZONE_COOKIE } from '$lib/utils/viewerTimeZone';

export function viewerTimeZone(cookies: Pick<Cookies, 'get'>): string {
	const timeZone = cookies.get(VIEWER_TIME_ZONE_COOKIE);
	return isTimeZone(timeZone) ? timeZone : 'UTC';
}

export function viewerToday(cookies: Pick<Cookies, 'get'>, now = new Date()): string {
	return localDateIn(viewerTimeZone(cookies), now);
}
