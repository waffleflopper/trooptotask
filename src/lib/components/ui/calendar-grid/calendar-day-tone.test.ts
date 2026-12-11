import { describe, expect, it } from 'vitest';
import { dayTone } from './calendar-day-tone';

describe('dayTone', () => {
	it('shows no tone on an ordinary day', () => {
		expect(dayTone({ weekend: false, holiday: false, today: false })).toBeUndefined();
	});

	it('lets today beat onboarding, a holiday and a weekend', () => {
		expect(dayTone({ weekend: true, holiday: true, onboarding: true, today: true })).toBe('today');
	});

	it('lets a holiday beat a weekend', () => {
		expect(dayTone({ weekend: true, holiday: true })).toBe('holiday');
	});

	it('shows a weekend when nothing else applies', () => {
		expect(dayTone({ weekend: true })).toBe('weekend');
	});
});
