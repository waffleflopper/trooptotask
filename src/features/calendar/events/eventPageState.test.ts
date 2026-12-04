import { describe, expect, it, vi } from 'vitest';
import { reloadCalendarEvents } from './eventPageState';

const current = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('$app/navigation', () => ({
	invalidate: async (_resource: string, keepState = false) => {
		if (!keepState) current.state = {};
	},
	goto: async () => {}
}));

const review = {
	eventDateReview: {
		before: { startsOn: '2026-10-19', endsOn: '2026-10-23' },
		after: { startsOn: '2026-10-20', endsOn: '2026-10-24' }
	}
};

describe('reloadCalendarEvents', () => {
	it('keeps the open date review through the reload', async () => {
		current.state = review;

		await reloadCalendarEvents();

		expect(current.state).toEqual(review);
	});
});
