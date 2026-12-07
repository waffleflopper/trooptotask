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
import { formatDate } from '$lib/utils/dates';
import { addDays, toDayNumber, VIEWER_DAY_DRIFT_FROM_UTC } from '$lib/utils/dayNumber';

const BASE = '2026-12-24';
type Range = CalendarBufferedRange;

const range = (from: number, to: number): Range => ({ rangeStart: addDays(BASE, from), rangeEnd: addDays(BASE, to) });
const daysOf = (r: Range) => {
	const days: number[] = [];
	for (let day = toDayNumber(r.rangeStart); day <= toDayNumber(r.rangeEnd); day++) days.push(day);
	return days;
};
const length = (r: Range) => toDayNumber(r.rangeEnd) - toDayNumber(r.rangeStart) + 1;
const overlapping = (a: Range, b: Range) => a.rangeStart <= b.rangeEnd && b.rangeStart <= a.rangeEnd;

const rangeArb = (maxStart: number, maxLength: number) =>
	fc
		.tuple(fc.integer({ min: 0, max: maxStart }), fc.integer({ min: 1, max: maxLength }))
		.map(([from, days]) => range(from, from + days - 1));

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('calendar range invariants', () => {
	// getCalendarRangeGaps (src/features/calendar/utils/calendarRange.ts:164) decides which days the coordinator still
	// has to read (CalendarRangeCoordinator.svelte.ts:115). It only compares endpoints and shifts by one day, so its
	// result depends only on the relative order of the four endpoints. Every such ordering, ties and adjacency
	// included, occurs among ranges inside 16 days, and BASE sits on a year boundary.
	it('PROVEN by exhaustion: gaps are exactly the requested days not loaded, in order, for all ranges within 16 days', () => {
		const ranges: (Range | null)[] = [null];
		for (let from = 0; from < 16; from++) for (let to = from; to < 16; to++) ranges.push(range(from, to));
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

	// chunkCalendarReadRange (calendarRange.ts:182) splits a read into server-sized pieces; the range API refuses a
	// read over MAX_CALENDAR_RANGE_DAYS. Its loop depends only on the range's length, exhausted here up to 1500 days.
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

	// The server bootstraps the calendar with initialCalendarCoverage(anchor, serverToday)
	// (calendarWorkspaceDelivery.server.ts:86) before it knows the viewer's day, which can differ from the server's by
	// VIEWER_DAY_DRIFT_FROM_UTC. The page then needs calendarViewCoverage(anchor, 'month', viewerToday)
	// (+page.svelte:43). The bootstrap must already hold that, or first paint waits on a second read.
	it('PROVEN by exhaustion: the bootstrap holds the month view for every viewer day within the drift, 2024..2027', () => {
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

	// rereadCalendarRange (CalendarRangeCoordinator.svelte.ts:242) turns a coverage into reads through readsFor
	// (:201). It must ask for every covered day of every collection, never ask for one day twice (overlapping reads
	// are merged into one), and keep each read within the API's day limit.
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

		// Before review, the import rereads the calendar for every row's dates it has not loaded
		// (statusImportLane.ts:222 via calendarReadsCovering, :83), so overlap checks see fresh saved entries. Every
		// row day must be read, no read may exceed the API limit or repeat a day, and a second pass over the same rows
		// reads nothing because the first pass recorded what it loaded.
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

		// commitChunk (statusImportLane.ts:175) splits rows so no request replaces more than AVAILABILITY_BATCH_LIMIT
		// saved entries (withinReplacementCap, :110). Review already refuses a row that alone replaces more (:262).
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
});
