import { isTimeZone } from './dates';

export const VIEWER_TIME_ZONE_COOKIE = 't2t_tz';

export const VIEWER_DAY_DEPENDENCY = 'app:viewer-day';

const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

function storedTimeZone(): string | undefined {
	const prefix = `${VIEWER_TIME_ZONE_COOKIE}=`;
	return document.cookie
		.split('; ')
		.find((cookie) => cookie.startsWith(prefix))
		?.slice(prefix.length);
}

export function rememberViewerTimeZone(): boolean {
	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	if (!isTimeZone(timeZone) || storedTimeZone() === timeZone) return false;
	const secure = location.protocol === 'https:' ? '; Secure' : '';
	document.cookie = `${VIEWER_TIME_ZONE_COOKIE}=${timeZone}; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
	return storedTimeZone() === timeZone;
}
