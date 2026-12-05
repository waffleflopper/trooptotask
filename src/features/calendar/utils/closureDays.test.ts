import { describe, expect, it } from 'vitest';
import type { SpecialDay } from '$features/calendar/contracts';
import { closureDates, partitionClosureDates } from './closureDays';

const closure = (date: string, name = 'Block leave'): SpecialDay => ({
	id: `c-${date}`,
	date,
	name,
	type: 'org-closure'
});
const federal = (date: string, name: string): SpecialDay => ({ id: `f-${date}`, date, name, type: 'federal-holiday' });

describe('closureDates', () => {
	it('drops Saturdays and Sundays from a skip-weekends range', () => {
		expect(closureDates({ startDate: '2026-12-18', endDate: '2026-12-22', skipWeekends: true })).toEqual({
			ok: true,
			dates: ['2026-12-18', '2026-12-21', '2026-12-22']
		});
	});

	it('keeps weekend days when skipping is off', () => {
		expect(closureDates({ startDate: '2026-12-18', endDate: '2026-12-21', skipWeekends: false })).toEqual({
			ok: true,
			dates: ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']
		});
	});

	it('gives a single weekday as one date when start and end match', () => {
		expect(closureDates({ startDate: '2026-10-09', endDate: '2026-10-09', skipWeekends: true })).toEqual({
			ok: true,
			dates: ['2026-10-09']
		});
	});

	it('gives no dates for a single weekend day when skipping is on', () => {
		expect(closureDates({ startDate: '2026-03-08', endDate: '2026-03-08', skipWeekends: true })).toEqual({
			ok: true,
			dates: []
		});
	});

	it('crosses a year boundary and a leap day', () => {
		expect(closureDates({ startDate: '2026-12-30', endDate: '2027-01-04', skipWeekends: true })).toEqual({
			ok: true,
			dates: ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-04']
		});
		expect(closureDates({ startDate: '2024-02-28', endDate: '2024-03-01', skipWeekends: false })).toEqual({
			ok: true,
			dates: ['2024-02-28', '2024-02-29', '2024-03-01']
		});
	});

	it('rejects a missing day, an end before the start and more than 366 dates', () => {
		expect(closureDates({ startDate: '2026-10-09', endDate: '', skipWeekends: true })).toEqual({
			ok: false,
			reason: 'missing-date'
		});
		expect(closureDates({ startDate: '', endDate: '2026-10-09', skipWeekends: true })).toEqual({
			ok: false,
			reason: 'missing-date'
		});
		expect(closureDates({ startDate: '2026-10-09', endDate: '2026-10-08', skipWeekends: false })).toEqual({
			ok: false,
			reason: 'end-before-start'
		});
		expect(closureDates({ startDate: '2028-01-01', endDate: '2028-12-31', skipWeekends: false })).toMatchObject({
			ok: true,
			dates: { length: 366 }
		});
		expect(closureDates({ startDate: '2027-01-01', endDate: '2028-01-02', skipWeekends: false })).toEqual({
			ok: false,
			reason: 'too-many-days'
		});
	});
});

describe('partitionClosureDates', () => {
	it('skips dates that already hold a holiday or a closure', () => {
		expect(
			partitionClosureDates(
				['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-28'],
				[federal('2026-12-25', 'Christmas Day'), closure('2026-12-28', 'Stand-down')]
			)
		).toEqual({ create: ['2026-12-23', '2026-12-24'], skip: ['2026-12-25', '2026-12-28'] });
	});
});
