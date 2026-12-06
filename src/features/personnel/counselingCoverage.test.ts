import { describe, expect, it } from 'vitest';
import { daysBetween } from '$lib/utils/dayNumber';
import { coverageWindow, coverageWindowStart, coveredMonthsOf } from './counselingCoverage';

describe('counseling coverage window', () => {
	it('runs from eleven months before the viewer day to the current month, across a year boundary', () => {
		expect(coverageWindow('2026-02-14')).toEqual([
			'2025-03',
			'2025-04',
			'2025-05',
			'2025-06',
			'2025-07',
			'2025-08',
			'2025-09',
			'2025-10',
			'2025-11',
			'2025-12',
			'2026-01',
			'2026-02'
		]);
		expect(coverageWindowStart('2026-02-14')).toBe('2025-03-01');
	});

	it('keeps only dates inside the window and counts a month once', () => {
		const dates = ['2026-10-02', '2026-10-28', '2025-10-31', '2025-11-01', '2024-01-05', '2026-11-01'];

		expect(coveredMonthsOf(dates, '2026-10-19')).toEqual(['2026-10', '2025-11']);
	});
});

describe('last counseled label', () => {
	it('counts calendar days in the viewer day, including over a month and daylight-saving change', () => {
		expect(daysBetween('2026-09-25', '2026-10-19')).toBe(24);
		expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
	});
});
