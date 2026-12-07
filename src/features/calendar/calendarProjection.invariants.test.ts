import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import type { ProjectedCommitment } from '$features/calendar/projection/calendarProjection';
import { commitmentsByPerson } from '$features/calendar/projection/projectionCommitments';
import { indexSpan, packRows } from '$features/calendar/projection/projectionLayout';
import { buildAvailabilityTracks } from '$features/calendar/utils/availabilityTracks';
import { addDays, dayWindow, toDayNumber } from '$lib/utils/dayNumber';

const FIRST_VISIBLE = '2026-03-02';
const links = { events: '/events', event: (id: string) => `/events/${id}`, tasking: (id: string) => `/taskings/${id}` };

const dayOffset = fc.integer({ min: -12, max: 45 });
const spanOffsets = fc
	.tuple(dayOffset, fc.integer({ min: 0, max: 20 }))
	.map(([start, length]) => ({ start, end: start + length }));
const windowDays = fc.integer({ min: 1, max: 42 });

const intersect = (a: { start: number; end: number }, b: { start: number; end: number }) =>
	a.start <= b.end && b.start <= a.end;

describe('calendar projection invariants', () => {
	// packRows (src/features/calendar/projection/projectionLayout.ts:30) lays out the events lane
	// (projectionLanes.ts:113). Data shape: spans of day offsets relative to the first visible day.
	it('packRows never overlaps two runs in one row and places every in-view span exactly once', () => {
		fc.assert(
			fc.property(
				fc.array(spanOffsets, { maxLength: 14 }),
				fc.integer({ min: 1, max: 3 }),
				windowDays,
				(offsets, rows, days) => {
					const spans = offsets.map((offset, index) => ({ item: { id: index }, ...offset }));
					const { runs, overflow } = packRows(spans, rows, days);
					for (const run of runs) {
						expect(run.row).toBeGreaterThanOrEqual(0);
						expect(run.row).toBeLessThan(rows);
						expect(0 <= run.start && run.start <= run.end && run.end <= days - 1).toBe(true);
					}
					for (const [i, a] of runs.entries()) {
						for (const b of runs.slice(i + 1)) if (a.row === b.row) expect(intersect(a, b)).toBe(false);
					}
					for (const span of spans) {
						const visible = span.end >= 0 && span.start <= days - 1;
						const placed = runs.filter((run) => run.item === span.item);
						const spilled = overflow.filter((item) => item === span.item);
						expect(placed.length + spilled.length).toBe(visible ? 1 : 0);
						for (const run of placed) {
							expect(run.start).toBe(Math.max(0, span.start));
							expect(run.end).toBe(Math.min(days - 1, span.end));
							expect(run.continuesBefore).toBe(span.start < 0);
							expect(run.continuesAfter).toBe(span.end > days - 1);
						}
						if (spilled.length > 0) {
							const clipped = { start: Math.max(0, span.start), end: Math.min(days - 1, span.end) };
							for (let row = 0; row < rows; row++) {
								expect(runs.some((run) => run.row === row && intersect(run, clipped))).toBe(true);
							}
						}
					}
				}
			)
		);
	});

	// commitmentsByPerson (projectionCommitments.ts:39) turns one person's tasking commitments into
	// non-overlapping segments for the person row. Every covered day must sit in exactly one segment, and a
	// segment must name exactly the taskings that cover each of its days.
	it('commitment segments partition the covered days and name exactly the taskings covering each day', () => {
		const commitment = fc.record({
			personnelId: fc.constantFrom('p-1', 'p-2'),
			offset: spanOffsets,
			conflicts: fc.boolean()
		});
		fc.assert(
			fc.property(fc.array(commitment, { maxLength: 10 }), windowDays, (drafts, days) => {
				const commitments: ProjectedCommitment[] = drafts.map((draft, index) => ({
					conflicts: draft.conflicts,
					taskingId: `t-${index}`,
					title: `Tasking ${index}`,
					personnelId: draft.personnelId,
					startsOn: addDays(FIRST_VISIBLE, draft.offset.start),
					endsOn: addDays(FIRST_VISIBLE, draft.offset.end)
				}));
				const byPerson = commitmentsByPerson(commitments, FIRST_VISIBLE, days, links);
				for (const personnelId of ['p-1', 'p-2']) {
					const own = commitments.filter((item) => item.personnelId === personnelId);
					const segments = byPerson.get(personnelId) ?? [];
					const coveringOn = (day: number) =>
						own
							.filter((item) => {
								const span = indexSpan(item, toDayNumber(FIRST_VISIBLE));
								return span.start <= day && day <= span.end;
							})
							.map((item) => item.taskingId);
					for (let day = 0; day < days; day++) {
						const holding = segments.filter((segment) => segment.start <= day && day <= segment.end);
						const covering = coveringOn(day);
						expect(holding.length).toBe(covering.length > 0 ? 1 : 0);
						if (holding.length === 0) continue;
						const [segment] = holding;
						const named =
							segment.kind === 'tasking' ? [segment.target.id] : segment.choices.map((choice) => choice.key);
						expect(named).toEqual(covering);
						expect(segment.conflicts).toBe(own.some((item) => covering.includes(item.taskingId) && item.conflicts));
					}
					for (const segment of segments) {
						expect(segment.start).toBeGreaterThanOrEqual(0);
						expect(segment.end).toBeLessThan(days);
					}
				}
			})
		);
	});

	describe('availability bars', () => {
		const statusTypes: StatusType[] = ['leave', 'tdy', 'school'].map((id, sortOrder) => ({
			id,
			name: id,
			color: '#000000',
			textColor: '#ffffff',
			shortLabel: null,
			rosterEffect: 'A',
			sortOrder,
			archivedAt: null
		}));
		const entryDraft = fc.record({
			personnelId: fc.constantFrom('p-1', 'p-2', 'p-3'),
			statusTypeId: fc.constantFrom('leave', 'tdy', 'school', 'deleted-status'),
			offset: spanOffsets
		});
		const entriesOf = (
			drafts: { personnelId: string; statusTypeId: string; offset: { start: number; end: number } }[]
		) =>
			drafts.map(
				(draft, index): AvailabilityEntry => ({
					id: `e-${String(index).padStart(2, '0')}`,
					personnelId: draft.personnelId,
					statusTypeId: draft.statusTypeId,
					startDate: addDays(FIRST_VISIBLE, draft.offset.start),
					endDate: addDays(FIRST_VISIBLE, draft.offset.end)
				})
			);

		// layoutBars (src/lib/components/patterns/calendar-bars/bar-layout.ts:241), reached through
		// buildAvailabilityTracks().layout (availabilityTracks.ts:52), draws one person's statuses in a full lane or a
		// top and bottom half lane. Two pieces drawn in the same lane must never overlap, and every entry must show.
		it('every visible status shows exactly once and no two pieces share lane space', () => {
			fc.assert(
				fc.property(fc.array(entryDraft, { maxLength: 12 }), windowDays, (drafts, days) => {
					const entries = entriesOf(drafts);
					const window = dayWindow(FIRST_VISIBLE, days);
					const tracks = buildAvailabilityTracks(entries, statusTypes);
					for (const personnelId of ['p-1', 'p-2', 'p-3']) {
						const { bars, overflows } = tracks.layout(personnelId, window, { view: 'strip' });
						const visible = entries
							.filter(
								(entry, index) =>
									entry.personnelId === personnelId &&
									entry.statusTypeId !== 'deleted-status' &&
									drafts[index].offset.end >= 0 &&
									drafts[index].offset.start <= days - 1
							)
							.map((entry) => entry.id);
						const shown = [
							...bars.map((bar) => bar.entry.id),
							...overflows.flatMap((overflow) => overflow.spans.map((span) => span.entry.id))
						];
						expect(shown.sort()).toEqual(visible.sort());
						for (const bar of bars) {
							expect(0 <= bar.start && bar.start <= bar.end && bar.end <= days - 1).toBe(true);
						}
						const full = bars.filter((bar) => bar.lane === 'full');
						const top = bars.filter((bar) => bar.lane === 'top');
						const bottom = [...bars.filter((bar) => bar.lane === 'bottom'), ...overflows];
						const everything = [...bars, ...overflows];
						for (const bar of full) {
							for (const other of everything) if (other !== bar) expect(intersect(bar, other)).toBe(false);
						}
						for (const lane of [top, bottom]) {
							for (const [i, a] of lane.entries()) {
								for (const b of lane.slice(i + 1)) expect(intersect(a, b)).toBe(false);
							}
						}
					}
				})
			);
		});

		// outCounts (availabilityTracks.ts:68) feeds the per-day "out" header. A person with several overlapping
		// statuses on one day is one person out, so each person counts at most once per day.
		it('outCounts counts each person once per day they have any status', () => {
			fc.assert(
				fc.property(fc.array(entryDraft, { maxLength: 12 }), windowDays, (drafts, days) => {
					const entries = entriesOf(drafts);
					const tracks = buildAvailabilityTracks(entries, statusTypes);
					const people = ['p-1', 'p-2', 'p-3'];
					const counts = tracks.outCounts(people, dayWindow(FIRST_VISIBLE, days));
					const expected = Array.from(
						{ length: days },
						(_, day) =>
							people.filter((personnelId) =>
								drafts.some(
									(draft) =>
										draft.personnelId === personnelId &&
										draft.statusTypeId !== 'deleted-status' &&
										draft.offset.start <= day &&
										day <= draft.offset.end
								)
							).length
					);
					expect([...counts]).toEqual(expected);
				})
			);
		});
	});
});
