import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rereadCalendarRange } from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import type { CalendarRangeData } from '$features/calendar/calendar.types';
import { AVAILABILITY_BATCH_LIMIT, type AvailabilityImportEntry } from '$features/calendar/contracts';
import { createStatusImportLane, type StatusImportColumns } from '$features/calendar/import/statusImportLane';
import {
	calendarViewCoverage,
	chunkCalendarReadRange,
	getCalendarRangeGaps,
	initialCalendarCoverage,
	MAX_CALENDAR_RANGE_DAYS,
	type CalendarBufferedRange,
	type CalendarRangeRequest
} from '$features/calendar/utils/calendarRange';
import { lastFirstSplitter, rosterPersonReference } from '$features/personnel';
import { parseImportDate } from '$lib/components/patterns/import-flow';
import { formatDate, parseDate } from '$lib/utils/dates';
import { addDays, fromDayNumber, toDayNumber, VIEWER_DAY_DRIFT_FROM_UTC } from '$lib/utils/dayNumber';

const BASE = '2026-12-24';
const ENDPOINT_ORDERING_SPAN_DAYS = 16;
type Range = CalendarBufferedRange;

const range = (from: number, to: number): Range => ({ rangeStart: addDays(BASE, from), rangeEnd: addDays(BASE, to) });
const daysOf = (r: Range) => {
	const days: number[] = [];
	for (let day = toDayNumber(r.rangeStart); day <= toDayNumber(r.rangeEnd); day++) days.push(day);
	return days;
};
const length = (r: Range) => toDayNumber(r.rangeEnd) - toDayNumber(r.rangeStart) + 1;
const overlapping = (a: Range, b: Range) => a.rangeStart <= b.rangeEnd && b.rangeStart <= a.rangeEnd;

const monthOf = (day: string) => day.slice(0, 7);

function uncachedFirstViews() {
	const within = (outer: Range, inner: Range) =>
		outer.rangeStart <= inner.rangeStart && inner.rangeEnd <= outer.rangeEnd;
	const views: { serverToday: string; viewerToday: string; held: boolean }[] = [];
	for (let day = toDayNumber('2024-01-01'); day <= toDayNumber('2027-12-31'); day++) {
		const serverToday = fromDayNumber(day);
		const initial = initialCalendarCoverage(parseDate(serverToday), serverToday);
		for (let drift = -VIEWER_DAY_DRIFT_FROM_UTC; drift <= VIEWER_DAY_DRIFT_FROM_UTC; drift++) {
			const viewerToday = addDays(serverToday, drift);
			const need = calendarViewCoverage(parseDate(viewerToday), 'month', viewerToday);
			const held = within(initial.availability, need.availability) && within(initial.assignments, need.assignments);
			views.push({ serverToday, viewerToday, held });
		}
	}
	return views;
}

const rangeArb = (maxStart: number, maxLength: number) =>
	fc
		.tuple(fc.integer({ min: 0, max: maxStart }), fc.integer({ min: 1, max: maxLength }))
		.map(([from, days]) => range(from, from + days - 1));

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('calendar range invariants', () => {
	it('PROVEN by exhaustion: gaps are exactly the requested days not loaded, in order, for all ranges within 16 days', () => {
		const ranges: (Range | null)[] = [null];
		for (let from = 0; from < ENDPOINT_ORDERING_SPAN_DAYS; from++) {
			for (let to = from; to < ENDPOINT_ORDERING_SPAN_DAYS; to++) ranges.push(range(from, to));
		}
		for (const loaded of ranges) {
			for (const requested of ranges) {
				if (!requested) continue;
				const gaps = getCalendarRangeGaps(loaded, requested);
				const held = new Set(loaded ? daysOf(loaded) : []);
				const missing = daysOf(requested).filter((day) => !held.has(day));
				const gapDays = gaps.flatMap(daysOf);
				const ordered = gaps.every(
					(gap, i) => gap.rangeStart <= gap.rangeEnd && (i === 0 || gaps[i - 1].rangeEnd < gap.rangeStart)
				);
				if (!ordered || gapDays.join() !== missing.join()) {
					expect.fail(
						`loaded ${JSON.stringify(loaded)} requested ${JSON.stringify(requested)} gave ${JSON.stringify(gaps)}`
					);
				}
			}
		}
	});

	it('PROVEN by exhaustion: chunks tile the range in order with none over 366 days, for every length 1..1500', () => {
		for (let days = 1; days <= 1500; days++) {
			const whole = range(0, days - 1);
			const chunks = chunkCalendarReadRange(whole);
			const tiled =
				chunks[0].rangeStart === whole.rangeStart &&
				chunks.at(-1)!.rangeEnd === whole.rangeEnd &&
				chunks.every(
					(chunk, i) =>
						length(chunk) >= 1 &&
						length(chunk) <= MAX_CALENDAR_RANGE_DAYS &&
						(i === 0 || toDayNumber(chunk.rangeStart) === toDayNumber(chunks[i - 1].rangeEnd) + 1)
				);
			if (!tiled) expect.fail(`${days} days chunked as ${JSON.stringify(chunks)}`);
		}
	});

	it('PROVEN by exhaustion: for a shared anchor, the bootstrap holds the month view for every viewer day within the drift, 2024..2027', () => {
		const within = (outer: Range, inner: Range) =>
			outer.rangeStart <= inner.rangeStart && inner.rangeEnd <= outer.rangeEnd;
		for (let year = 2024; year <= 2027; year++) {
			for (let month = 0; month < 12; month++) {
				const anchor = new Date(year, month, 1 + ((year + month) % 28));
				const firstVisible = formatDate(new Date(year, month, 1));
				for (let offset = -100; offset <= 70; offset++) {
					const serverToday = addDays(firstVisible, offset);
					const initial = initialCalendarCoverage(anchor, serverToday);
					for (let drift = -VIEWER_DAY_DRIFT_FROM_UTC; drift <= VIEWER_DAY_DRIFT_FROM_UTC; drift++) {
						const need = calendarViewCoverage(anchor, 'month', addDays(serverToday, drift));
						if (!within(initial.availability, need.availability) || !within(initial.assignments, need.assignments)) {
							expect.fail(
								`anchor ${formatDate(anchor)} server ${serverToday} drift ${drift}: ${JSON.stringify({ initial, need })}`
							);
						}
					}
				}
			}
		}
	});

	it('PROVEN by exhaustion over every server day 2024..2027 and drift -1..1, with no anchor cookie: the bootstrap holds the viewer’s month view whenever the viewer is not in an earlier month than the server', () => {
		const views = uncachedFirstViews().filter((view) => monthOf(view.viewerToday) >= monthOf(view.serverToday));
		expect(views.some((view) => monthOf(view.viewerToday) !== monthOf(view.serverToday))).toBe(true);
		expect(views.filter((view) => !view.held)).toEqual([]);
	});

	it('reread requests cover every day once, merge across collections, and stay within 366 days', async () => {
		const coverageArb = fc.record(
			{ availability: rangeArb(600, 500), assignments: rangeArb(600, 500), events: rangeArb(600, 500) },
			{ requiredKeys: [] }
		);
		await fc.assert(
			fc.asyncProperty(coverageArb, async (coverage) => {
				const requests: CalendarRangeRequest[] = [];
				const result = await rereadCalendarRange({
					orgId: 'org-1',
					coverage,
					isCurrent: () => true,
					loadRange: async (_orgId, read): Promise<CalendarRangeData> => {
						requests.push(read);
						return {
							rangeStart: read.rangeStart,
							rangeEnd: read.rangeEnd,
							...(read.collections.includes('availability') && { availabilityEntries: [] }),
							...(read.collections.includes('assignments') && { specialDays: [], dailyAssignments: [] })
						};
					}
				});
				expect(result).toBe('read');
				for (const [i, a] of requests.entries()) {
					expect(length(a)).toBeGreaterThanOrEqual(1);
					expect(length(a)).toBeLessThanOrEqual(MAX_CALENDAR_RANGE_DAYS);
					for (const b of requests.slice(i + 1)) expect(overlapping(a, b)).toBe(false);
				}
				for (const [collection, span] of Object.entries(coverage)) {
					const read = new Set(requests.filter((r) => r.collections.includes(collection as never)).flatMap(daysOf));
					expect(daysOf(span).every((day) => read.has(day))).toBe(true);
				}
			}),
			{ numRuns: 60 }
		);
	});

	describe('status import', () => {
		function lane(reread: (coverage: { availability: Range }) => void, loaded: Range[] = []) {
			return createStatusImportLane({
				orgId: 'org-1',
				orgUrlSegment: 'unit',
				person: rosterPersonReference<StatusImportColumns>([]),
				nameSplitter: lastFirstSplitter<StatusImportColumns>(),
				statusTypes: [],
				entries: [],
				loaded,
				reread: async (coverage) => {
					reread(coverage);
					return 'read';
				},
				isMounted: () => true
			});
		}

		it('pre-review reads cover every unloaded row day once, within 366 days, and a second pass reads nothing', async () => {
			const rowArb = fc
				.tuple(fc.integer({ min: 0, max: 900 }), fc.integer({ min: 0, max: 400 }), fc.boolean())
				.map(([from, days, reversed]) => {
					const r = range(from, from + days);
					const [startDate, endDate] = (reversed ? [r.rangeEnd, r.rangeStart] : [r.rangeStart, r.rangeEnd]).map(
						(date) => parseImportDate(date)!
					);
					return { startDate, endDate };
				});
			await fc.assert(
				fc.asyncProperty(
					fc.array(rowArb, { maxLength: 8 }),
					fc.array(rangeArb(900, 200), { maxLength: 3 }),
					async (rows, alreadyLoaded) => {
						const reads: Range[] = [];
						const loaded = [...alreadyLoaded];
						const importLane = lane(({ availability }) => reads.push(availability), loaded);
						await importLane.beforeReview!(rows);
						const held = new Set(alreadyLoaded.flatMap(daysOf));
						const readDays = reads.flatMap(daysOf);
						expect(new Set(readDays).size).toBe(readDays.length);
						expect(reads.every((r) => length(r) >= 1 && length(r) <= MAX_CALENDAR_RANGE_DAYS)).toBe(true);
						const readSet = new Set(readDays);
						for (const row of rows) {
							const [first, last] = [row.startDate, row.endDate].sort();
							for (const day of daysOf({ rangeStart: first, rangeEnd: last })) {
								expect(held.has(day) || readSet.has(day)).toBe(true);
							}
						}
						reads.length = 0;
						await importLane.beforeReview!(rows);
						expect(reads).toEqual([]);
					}
				),
				{ numRuns: 80 }
			);
		});

		it('commitChunk sends every row once, in order, and no request replaces more than the batch limit', async () => {
			const rowArb = fc.integer({ min: 0, max: AVAILABILITY_BATCH_LIMIT });
			await fc.assert(
				fc.asyncProperty(fc.array(rowArb, { minLength: 1, maxLength: 12 }), async (replaceCounts) => {
					const bodies: AvailabilityImportEntry[][] = [];
					vi.stubGlobal(
						'fetch',
						vi.fn(async (_url: string, init: RequestInit) => {
							const { entries } = JSON.parse(String(init.body)) as { entries: AvailabilityImportEntry[] };
							bodies.push(entries);
							return Response.json({ added: entries.length, removed: 0, errors: [] });
						})
					);
					const rows: AvailabilityImportEntry[] = replaceCounts.map((count, index) => {
						const base = { personnelId: `p-${index}`, statusTypeId: 's', startDate: BASE, endDate: BASE, note: null };
						if (count === 0) return { ...base, overlap: 'none' };
						return {
							...base,
							overlap: 'replace',
							replaces: Array.from({ length: count }, (_, at) => ({
								id: `e-${index}-${at}`,
								statusTypeId: 's',
								startDate: BASE,
								endDate: BASE,
								note: null
							}))
						};
					});
					const reply = await lane(() => {}).commitChunk(rows);
					expect(reply.kind).toBe('saved');
					expect(bodies.flat().map((entry) => entry.personnelId)).toEqual(rows.map((row) => row.personnelId));
					for (const body of bodies) {
						const replaced = body.reduce(
							(sum, entry) => sum + (entry.overlap === 'replace' ? entry.replaces.length : 0),
							0
						);
						expect(replaced).toBeLessThanOrEqual(AVAILABILITY_BATCH_LIMIT);
						expect(body.length).toBeGreaterThan(0);
					}
				}),
				{ numRuns: 40 }
			);
		});
	});

	describe('counterexamples', () => {
		it('CAL-27: with no anchor cookie, a viewer one day behind the server across a month boundary finds the bootstrap holding the wrong months, so the first view reads again', () => {
			const initial = initialCalendarCoverage(parseDate('2027-01-01'), '2027-01-01');
			const need = calendarViewCoverage(parseDate('2026-12-31'), 'month', '2026-12-31');
			expect(initial.assignments).toEqual({ rangeStart: '2027-01-01', rangeEnd: '2027-02-28' });
			expect(initial.availability).toEqual({ rangeStart: '2026-12-31', rangeEnd: '2027-02-28' });
			expect(need.assignments).toEqual({ rangeStart: '2026-12-01', rangeEnd: '2026-12-31' });
			expect(need.availability).toEqual({ rangeStart: '2026-12-01', rangeEnd: '2026-12-31' });
			expect(getCalendarRangeGaps(initial.assignments, need.assignments)).toEqual([need.assignments]);
			expect(getCalendarRangeGaps(initial.availability, need.availability)).toEqual([
				{ rangeStart: '2026-12-01', rangeEnd: '2026-12-30' }
			]);
		});

		it('CAL-27: every server day 2024..2027 on which the viewer is in an earlier month, the bootstrap fails to hold the month view', () => {
			const behind = uncachedFirstViews().filter((view) => monthOf(view.viewerToday) < monthOf(view.serverToday));
			expect(behind).toHaveLength(48);
			expect(behind.filter((view) => view.held)).toEqual([]);
		});
	});
});
