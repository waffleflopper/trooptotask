import { describe, expect, it } from 'vitest';
import {
	calendarProjectionSchema,
	EMPTY_PROJECTION,
	replaceProjectionRange,
	type ProjectedCommitment,
	type ProjectedEvent
} from './calendarProjection';

const ids = {
	event: '11111111-1111-4111-8111-111111111111',
	other: '22222222-2222-4222-8222-222222222222',
	tasking: '33333333-3333-4333-8333-333333333333',
	person: '44444444-4444-4444-8444-444444444444'
};

const event = (overrides: Partial<ProjectedEvent> = {}): ProjectedEvent => ({
	id: ids.event,
	title: 'Field exercise',
	startsOn: '2026-05-04',
	endsOn: '2026-05-06',
	cancelled: false,
	hasWork: false,
	host: null,
	...overrides
});

const commitment = (overrides: Partial<ProjectedCommitment> = {}): ProjectedCommitment => ({
	conflicts: false,
	taskingId: ids.tasking,
	title: 'Submit roster',
	personnelId: ids.person,
	startsOn: '2026-05-04',
	endsOn: '2026-05-06',
	...overrides
});

describe('replaceProjectionRange', () => {
	const may = { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' };

	it('drops what an earlier read held over the range and keeps what lies outside it', () => {
		const outside = commitment({ taskingId: ids.other, startsOn: '2026-07-01', endsOn: '2026-07-02' });
		const stale = commitment({ startsOn: '2026-05-30', endsOn: '2026-06-02' });

		const result = replaceProjectionRange(
			{ ...EMPTY_PROJECTION, commitments: [stale, outside], events: [event()] },
			may,
			EMPTY_PROJECTION
		);

		expect(result.commitments).toEqual([outside]);
		expect(result.events).toEqual([]);
	});
});

describe('calendarProjectionSchema', () => {
	it('accepts what the database returns and refuses a row without a date', () => {
		const shaped = { ...EMPTY_PROJECTION, events: [event()] };

		expect(calendarProjectionSchema.parse(shaped)).toEqual(shaped);
		expect(() => calendarProjectionSchema.parse({ ...shaped, events: [{ ...event(), startsOn: null }] })).toThrow();
	});
});
