import { afterEach, describe, expect, it } from 'vitest';
import { formatTimestampDayMonth, groupFollowUps } from './logModel';
import { makeFollowUp } from './logFixtures.test-support';

const TODAY = '2026-10-19';

describe('groupFollowUps', () => {
	const rows = [
		makeFollowUp({ id: 'undated', dueDate: null }),
		makeFollowUp({ id: 'later', dueDate: '2026-10-30' }),
		makeFollowUp({ id: 'late', dueDate: '2026-10-10' }),
		makeFollowUp({ id: 'today', dueDate: TODAY }),
		makeFollowUp({ id: 'done-old', status: 'completed', completedAt: '2026-10-02T09:00:00.000Z' }),
		makeFollowUp({ id: 'done-new', status: 'completed', completedAt: '2026-10-12T09:00:00.000Z' }),
		makeFollowUp({ id: 'gone', status: 'archived' })
	];

	it('orders open follow-ups by due date with undated last and counts the overdue ones', () => {
		const groups = groupFollowUps(rows, TODAY);

		expect(groups.open.map((row) => row.id)).toEqual(['late', 'today', 'later', 'undated']);
		expect(groups.overdue).toBe(1);
	});

	it('lists completed follow-ups newest first and leaves archived ones out', () => {
		const groups = groupFollowUps(rows, TODAY);

		expect(groups.completed.map((row) => row.id)).toEqual(['done-new', 'done-old']);
	});
});

describe('formatTimestampDayMonth', () => {
	const originalTimezone = process.env.TZ;
	afterEach(() => {
		if (originalTimezone === undefined) delete process.env.TZ;
		else process.env.TZ = originalTimezone;
	});

	it('dates a timestamp by the viewer local day', () => {
		process.env.TZ = 'America/New_York';

		expect(formatTimestampDayMonth('2026-10-15T00:30:00.000Z')).toBe('14 Oct');
	});
});
