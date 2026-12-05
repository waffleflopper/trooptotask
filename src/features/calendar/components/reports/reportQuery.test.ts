import { describe, expect, it } from 'vitest';
import { extendRange, reportRange, shiftReportStart, type LensSpan } from './reportQuery';

const ahead: LensSpan = { direction: 'ahead', defaultDays: 30 };
const back: LensSpan = { direction: 'back', defaultDays: 90 };

describe('reportRange', () => {
	it('spans the days from today inclusive, across a month end, for a lens that looks ahead', () => {
		expect(reportRange({ lens: 'availability', days: 30, start: null }, '2026-11-03', ahead)).toEqual({
			start: '2026-11-03',
			end: '2026-12-02'
		});
	});

	it('ends on yesterday for a lens that looks back', () => {
		expect(reportRange({ lens: 'time-away', days: 90, start: null }, '2026-11-03', back)).toEqual({
			start: '2026-08-05',
			end: '2026-11-02'
		});
		expect(reportRange({ lens: 'time-away', days: 14, start: null }, '2026-03-05', back)).toEqual({
			start: '2026-02-19',
			end: '2026-03-04'
		});
	});

	it('runs forward from a start the address names, whichever way the lens looks', () => {
		expect(reportRange({ lens: 'time-away', days: 30, start: '2026-09-01' }, '2026-11-03', back)).toEqual({
			start: '2026-09-01',
			end: '2026-09-30'
		});
	});

	it('is unknown until today is known, unless the address names a start', () => {
		expect(reportRange({ lens: 'availability', days: 14, start: null }, null, ahead)).toBeNull();
		expect(reportRange({ lens: 'time-away', days: 14, start: null }, null, back)).toBeNull();
		expect(reportRange({ lens: 'availability', days: 14, start: '2026-02-20' }, null, ahead)).toEqual({
			start: '2026-02-20',
			end: '2026-03-05'
		});
	});
});

describe('extendRange', () => {
	it('moves the end later and keeps the start', () => {
		expect(extendRange({ start: '2026-08-05', end: '2026-11-02' }, 60)).toEqual({
			start: '2026-08-05',
			end: '2027-01-01'
		});
	});
});

describe('shiftReportStart', () => {
	it('moves a lens that looks ahead one span later or earlier', () => {
		const range = { start: '2026-11-03', end: '2026-12-02' };
		expect(shiftReportStart(range, 30, 1, ahead, '2026-11-03')).toBe('2026-12-03');
		expect(shiftReportStart(range, 30, -1, ahead, '2026-11-03')).toBe('2026-10-04');
	});

	it('moves a lens that looks back one span earlier, and one later until it closes on yesterday', () => {
		const older = { start: '2026-05-07', end: '2026-08-04' };
		expect(shiftReportStart(older, 90, -1, back, '2026-11-03')).toBe('2026-02-06');
		expect(shiftReportStart(older, 90, 1, back, '2026-11-03')).toBe('2026-08-05');

		const latest = { start: '2026-08-05', end: '2026-11-02' };
		expect(shiftReportStart(latest, 90, 1, back, '2026-11-03')).toBeNull();
		expect(shiftReportStart(latest, 90, -1, back, '2026-11-03')).toBe('2026-05-07');
	});

	it('stops a later move at the latest span instead of running past yesterday', () => {
		const nearlyLatest = { start: '2026-06-10', end: '2026-09-07' };
		expect(shiftReportStart(nearlyLatest, 90, 1, back, '2026-11-03')).toBe('2026-08-05');
	});

	it('cannot move a back lens later while today is unknown', () => {
		expect(shiftReportStart({ start: '2026-05-07', end: '2026-08-04' }, 90, 1, back, null)).toBeNull();
	});
});
