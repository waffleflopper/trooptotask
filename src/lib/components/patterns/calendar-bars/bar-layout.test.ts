import { describe, expect, it } from 'vitest';
import { layoutBars, type AvailabilitySpan, type BarEntry, type BarStatus, type LabelPolicy } from './bar-layout';
import { dayWindow, toDayNumber } from '$lib/utils/dayNumber';

const status = (name: string, shortLabel: string | null = null): BarStatus => ({
	name,
	color: '#16a34a',
	textColor: '#ffffff',
	shortLabel
});

const leave = status('Leave');
const sick = status('Sick');
const appointment = status('Appointment', 'APT');
const school = status('School');

function span(id: string, kind: BarStatus, startDate: string, endDate: string, note: string | null = null) {
	const entry: BarEntry = { id, note };
	return { entry, status: kind, start: toDayNumber(startDate), end: toDayNumber(endDate) } satisfies AvailabilitySpan;
}

const oct19To28 = dayWindow('2026-10-19', 10);
const month: LabelPolicy = { view: 'month', showStatusText: false };

function placements(spans: AvailabilitySpan[], window = oct19To28, policy: LabelPolicy = month) {
	const layout = layoutBars(spans, window, policy);
	return {
		bars: layout.bars.map((bar) => ({
			id: bar.entry.id,
			start: bar.start,
			end: bar.end,
			lane: bar.lane,
			before: bar.continuesBefore,
			after: bar.continuesAfter,
			label: bar.label
		})),
		overflows: layout.overflows.map((overflow) => ({
			start: overflow.start,
			end: overflow.end,
			ids: overflow.spans.map((item) => item.entry.id),
			description: overflow.description
		}))
	};
}

describe('layoutBars in the month view', () => {
	it('squares the clipped end of an entry that runs past either edge of the window', () => {
		expect(
			placements([
				span('school', school, '2026-10-26', '2026-11-03'),
				span('leave', leave, '2026-10-10', '2026-10-20', 'Block leave')
			]).bars
		).toEqual([
			{
				id: 'leave',
				start: 0,
				end: 1,
				lane: 'full',
				before: true,
				after: false,
				label: { kind: 'name', text: 'Leave' }
			},
			{
				id: 'school',
				start: 7,
				end: 9,
				lane: 'full',
				before: false,
				after: true,
				label: { kind: 'name', text: 'School' }
			}
		]);
	});

	it('keeps entries that only touch on consecutive days as separate full bars', () => {
		expect(
			placements([span('a', leave, '2026-10-19', '2026-10-21'), span('b', sick, '2026-10-22', '2026-10-23')]).bars.map(
				(bar) => [bar.id, bar.lane]
			)
		).toEqual([
			['a', 'full'],
			['b', 'full']
		]);
	});

	it('draws nothing for an entry outside the window', () => {
		expect(placements([span('later', leave, '2026-10-29', '2026-11-02')])).toEqual({ bars: [], overflows: [] });
	});

	it('summarizes every entry beyond the first lane when a cluster needs a third lane', () => {
		const result = placements(
			[
				span('a', leave, '2026-10-01', '2026-10-08'),
				span('b', sick, '2026-10-03', '2026-10-06'),
				span('c', appointment, '2026-10-04', '2026-10-05')
			],
			dayWindow('2026-10-01', 31)
		);

		expect(result.bars.map((bar) => [bar.id, bar.lane, bar.start, bar.end])).toEqual([['a', 'top', 0, 7]]);
		expect(result.overflows).toEqual([
			{ start: 2, end: 5, ids: ['b', 'c'], description: '2 more entries, 3 to 6 October 2026' }
		]);
	});
});
