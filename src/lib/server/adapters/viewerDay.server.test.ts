import { describe, expect, it } from 'vitest';
import { viewerTimeZone, viewerToday } from './viewerDay.server';

const cookies = (value?: string) => ({ get: (name: string) => (name === 't2t_tz' ? value : undefined) });
const now = new Date('2026-10-15T00:30:00Z');

describe('viewerTimeZone', () => {
	it('returns the zone the browser reported, or UTC for a missing or invalid cookie', () => {
		expect(viewerTimeZone(cookies('Pacific/Kiritimati'))).toBe('Pacific/Kiritimati');
		expect(viewerTimeZone(cookies())).toBe('UTC');
		expect(viewerTimeZone(cookies('Mars/Base'))).toBe('UTC');
	});
});

describe('viewerToday', () => {
	it('returns the day in the time zone the browser reported', () => {
		expect(viewerToday(cookies('America/New_York'), now)).toBe('2026-10-14');
		expect(viewerToday(cookies('Asia/Seoul'), now)).toBe('2026-10-15');
	});

	it.each([undefined, '', 'Mars/Base', 'America/New_York; Domain=evil.test'])(
		'falls back to the UTC day for the cookie %j',
		(value) => {
			expect(viewerToday(cookies(value), now)).toBe('2026-10-15');
		}
	);
});
