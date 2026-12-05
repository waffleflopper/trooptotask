import { describe, expect, it } from 'vitest';
import { activityInstantRange } from './activityQuery';

describe('activityInstantRange', () => {
	it('spans from the first day start to the start of the day after the last day, in the viewer zone', () => {
		const range = activityInstantRange({ from: '2026-10-20', to: '2026-10-22' }, 'America/Anchorage');

		expect(range.from?.toISOString()).toBe('2026-10-20T08:00:00.000Z');
		expect(range.to?.toISOString()).toBe('2026-10-23T08:00:00.000Z');
	});

	it('leaves an unchosen side open and swaps a reversed range', () => {
		expect(activityInstantRange({ from: '', to: '' }, 'UTC')).toEqual({ from: null, to: null });
		expect(activityInstantRange({ from: '2026-10-22', to: '2026-10-20' }, 'UTC')).toEqual({
			from: new Date('2026-10-20T00:00:00.000Z'),
			to: new Date('2026-10-23T00:00:00.000Z')
		});
	});

	it('counts the day a daylight saving change shortens or lengthens as one day', () => {
		const range = activityInstantRange({ from: '2026-11-01', to: '2026-11-01' }, 'America/New_York');

		expect(range.from?.toISOString()).toBe('2026-11-01T04:00:00.000Z');
		expect(range.to?.toISOString()).toBe('2026-11-02T05:00:00.000Z');
	});
});
