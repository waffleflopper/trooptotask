import type { CalendarBootstrap, CalendarRangeData } from '$features/calendar/calendar.types';
import { untrack } from 'svelte';
import { capabilityMeets, type CapabilityMap } from '$lib/access/memberAccessShape';
import { stillInOrganizationLifetime } from '$lib/stores/core';
import { toDayNumber } from '$lib/utils/dayNumber';
import type { LaneWorkspaceState } from '$lib/utils/laneWorkspace.svelte';
import {
	CALENDAR_RANGE_COLLECTIONS,
	chunkCalendarReadRange,
	getCalendarRangeGaps,
	planCalendarRangeReads,
	type CalendarBufferedRange,
	type CalendarCoverage,
	type CalendarRangeCollection,
	type CalendarRangeRequest
} from '$features/calendar/utils/calendarRange';
import {
	EMPTY_PROJECTION,
	EMPTY_TASKING_FACTS,
	mergeTaskingFacts,
	replaceProjectionRange,
	type CalendarProjection,
	type CalendarTaskingFacts
} from '$features/calendar/projection/calendarProjection';
import {
	beginCalendarRangeRead,
	loadCalendarRange,
	mergeCalendarRangeIntoStores,
	rereadAssignments as rereadOrganizationAssignments,
	type RereadResult
} from '$features/calendar/utils/calendarRangeLoader';

type CarriedRange = Pick<CalendarBootstrap, 'rangeStart' | 'rangeEnd' | 'availabilityRange'>;

export interface CalendarRangeOptions {
	/** The Calendar Lane workspace whose stores the reads fill. Its months need no read. */
	workspace: { readonly state: LaneWorkspaceState<{ data: CarriedRange }> };
	/** Who is looking at which Organization. Only a Calendar viewer reads. */
	shell: () => { org: { id: string }; member?: { capabilityMap: CapabilityMap } } | null | undefined;
	loadRange?: typeof loadCalendarRange;
}

export type CalendarRangeStatus = 'ready' | 'loading' | 'error';

/** What a component shows of the days it declared. It lasts as long as the component. */
export interface CalendarRangeNeed {
	/** The matrix days; the Events region alone has `projectionStatus`. */
	readonly status: CalendarRangeStatus;
	/** Days shown from before the workspace refreshed could not be read again. */
	readonly refreshFailed: boolean;
	readonly projectionStatus: CalendarRangeStatus;
	/** Reads again the days of this need that failed. */
	retry(): void;
}

/** Disjoint spans per collection. */
type Spans = Partial<Record<CalendarRangeCollection, readonly CalendarBufferedRange[]>>;

interface RangeRead {
	orgId: string;
	request: CalendarRangeRequest;
	generation: number;
}

const MAX_READS_IN_FLIGHT = 2;

const overlaps = (a: CalendarBufferedRange, b: CalendarBufferedRange) =>
	a.rangeStart <= b.rangeEnd && b.rangeStart <= a.rangeEnd;

const touches = (a: CalendarBufferedRange, b: CalendarBufferedRange) =>
	toDayNumber(a.rangeStart) <= toDayNumber(b.rangeEnd) + 1 && toDayNumber(b.rangeStart) <= toDayNumber(a.rangeEnd) + 1;

/** The days of `range` that none of `spans` covers. */
function missing(spans: readonly CalendarBufferedRange[] | undefined, range: CalendarBufferedRange) {
	return (spans ?? []).reduce<CalendarBufferedRange[]>(
		(gaps, span) => gaps.flatMap((gap) => getCalendarRangeGaps(span, gap)),
		[range]
	);
}

/** `spans` with the collections' days of `read` added; spans that overlap or touch it join it. */
function withRead(spans: Spans, read: CalendarBufferedRange, collections: readonly CalendarRangeCollection[]): Spans {
	const next = { ...spans };
	for (const collection of collections) {
		let joined: CalendarBufferedRange = { rangeStart: read.rangeStart, rangeEnd: read.rangeEnd };
		const apart: CalendarBufferedRange[] = [];
		for (const span of next[collection] ?? []) {
			if (!touches(span, joined)) apart.push(span);
			else
				joined = {
					rangeStart: span.rangeStart < joined.rangeStart ? span.rangeStart : joined.rangeStart,
					rangeEnd: span.rangeEnd > joined.rangeEnd ? span.rangeEnd : joined.rangeEnd
				};
		}
		next[collection] = [...apart, joined];
	}
	return next;
}

function spansOf(reads: readonly CalendarRangeRequest[]): Spans {
	return reads.reduce<Spans>((spans, read) => withRead(spans, read, read.collections), {});
}

function covers(spans: Spans, coverage: CalendarCoverage): boolean {
	return CALENDAR_RANGE_COLLECTIONS.every((collection) => {
		const range = coverage[collection];
		return !range || missing(spans[collection], range).length === 0;
	});
}

/** The matrix does not wait for Events, so their days are not part of its status. */
function withoutEvents({ events: _events, ...coverage }: CalendarCoverage): CalendarCoverage {
	return coverage;
}

/** One read per span of missing days, in spans of at most 366 days; collections whose days overlap share it. */
function readsFor(gaps: readonly { collection: CalendarRangeCollection; span: CalendarBufferedRange }[]) {
	let reads: CalendarRangeRequest[] = [];
	for (const { collection, span } of gaps) {
		const together = reads.filter((read) => overlaps(read, span));
		const merged = together.reduce<CalendarRangeRequest>(
			(read, other) => ({
				rangeStart: other.rangeStart < read.rangeStart ? other.rangeStart : read.rangeStart,
				rangeEnd: other.rangeEnd > read.rangeEnd ? other.rangeEnd : read.rangeEnd,
				collections: CALENDAR_RANGE_COLLECTIONS.filter(
					(name) => read.collections.includes(name) || other.collections.includes(name)
				)
			}),
			{ ...span, collections: [collection] }
		);
		reads = [...reads.filter((read) => !together.includes(read)), merged];
	}
	return reads.flatMap(({ collections, ...span }) =>
		chunkCalendarReadRange(span).map((chunk) => ({ ...chunk, collections }))
	);
}

/**
 * The Calendar Lane workspace's date ranges beyond the months it carries. Every component under the Calendar layout
 * declares the days it shows with `need`; the coordinator reads the days no read has answered since the workspace
 * last refreshed, once for all needs, and fills the lane's stores.
 *
 * A refresh in the same scope keeps every held day on screen and reads it again when a need still shows it. A change
 * of Organization or access, which empties the workspace, forgets every day and drops the replies still on their way.
 */
export class CalendarRangeCoordinator {
	/** Events, suspenses and commitments of the days read so far; every read adds to it. */
	projection = $state.raw<CalendarProjection>(EMPTY_PROJECTION);
	taskingFacts = $state.raw<CalendarTaskingFacts>(EMPTY_TASKING_FACTS);

	/** The days whose rows the stores hold. A refresh keeps them on screen. */
	#held = $state.raw<Spans>({});
	/** The days read since the workspace last refreshed, or carried by it; always within `#held`. */
	#current = $state.raw<Spans>({});
	/** Reads asked for since the last refresh and not answered yet. */
	#reading = $state.raw<RangeRead[]>([]);
	/** Reads that failed since the last refresh; their days wait for a retry. A refused projection fails `events`. */
	#failed = $state.raw<CalendarRangeRequest[]>([]);
	#needs = $state.raw<(() => CalendarCoverage | null)[]>([]);

	/** Changes on every refresh and reset: replies to reads asked before it are dropped. */
	#generation = 0;
	/** Changes on every reset. */
	#scope = 0;
	// Rereads after Tasking writes overlap without starting a range read, so they keep their own order.
	#eventsSerial = 0;
	#queue: RangeRead[] = [];
	#inFlight = 0;

	readonly #options: CalendarRangeOptions;
	readonly #loadRange: typeof loadCalendarRange;
	readonly #carried = $derived.by((): CarriedRange | undefined => {
		const state = this.#options.workspace.state;
		return state.status === 'ready' ? state.value.data : undefined;
	});
	readonly #orgId = $derived.by((): string | null => {
		if (!this.#carried) return null;
		const shell = this.#options.shell();
		return shell?.member && capabilityMeets(shell.member.capabilityMap.calendar, 'view') ? shell.org.id : null;
	});

	constructor(options: CalendarRangeOptions) {
		this.#options = options;
		this.#loadRange = options.loadRange ?? loadCalendarRange;
		$effect(() => {
			const carried = this.#carried;
			untrack(() => (carried ? this.#revalidate(carried) : this.#reset()));
		});
		$effect(() => {
			const orgId = this.#orgId;
			if (!orgId) return;
			const reads = this.#plan();
			if (reads.length > 0) untrack(() => this.#start(orgId, reads));
		});
	}

	/**
	 * Declares the days a component shows, for as long as it is mounted. Call it while the component initializes;
	 * `coverage` returns null while the component needs nothing, and a need that declares nothing reports loading.
	 */
	need(coverage: () => CalendarCoverage | null): CalendarRangeNeed {
		$effect(() => {
			untrack(() => (this.#needs = [...this.#needs, coverage]));
			return () => untrack(() => (this.#needs = this.#needs.filter((need) => need !== coverage)));
		});
		const status = (): CalendarRangeStatus => {
			const needed = coverage();
			return needed ? this.#statusOf(withoutEvents(needed)) : 'loading';
		};
		const refreshFailed = () => {
			const needed = coverage();
			return needed ? this.#refreshFailed(needed) : false;
		};
		const projectionStatus = (): CalendarRangeStatus => {
			const needed = coverage();
			if (!needed) return 'loading';
			return needed.events ? this.#statusOf({ events: needed.events }) : 'ready';
		};
		const retry = () => {
			const needed = untrack(coverage);
			if (needed) this.#retry(needed);
		};
		return {
			get status() {
				return status();
			},
			get refreshFailed() {
				return refreshFailed();
			},
			get projectionStatus() {
				return projectionStatus();
			},
			retry
		};
	}

	/** Whether the stores hold rows for every day of `coverage`, read since the refresh or kept from before it. */
	holds(coverage: CalendarCoverage): boolean {
		return covers(this.#held, coverage);
	}

	/**
	 * Reads the assignments of `range` again, held or not, after a write the server refused because another operator
	 * changed them. Coverage and every need's status stay as they are. Nothing is applied once the user has left the
	 * Organization or its access changed; a failed read leaves the stores as they were.
	 */
	rereadAssignments(range: CalendarBufferedRange): Promise<RereadResult> {
		const orgId = untrack(() => this.#orgId);
		if (!orgId) return Promise.resolve('abandoned');
		const scope = this.#scope;
		return rereadOrganizationAssignments(orgId, range, {
			isCurrent: () => scope === this.#scope,
			loadRange: this.#loadRange
		});
	}

	/**
	 * Reads the held Events again after a Tasking write, so markers, cards and the badge show the result. Nothing is
	 * applied once the user has left the Organization, the workspace refreshed or another reread started meanwhile.
	 */
	async rereadEvents(): Promise<RereadResult> {
		const orgId = untrack(() => this.#orgId);
		const events = untrack(() => this.#held.events) ?? [];
		if (!orgId || events.length === 0) return 'read';
		const generation = this.#generation;
		const eventsSerial = ++this.#eventsSerial;
		const sameOrganization = stillInOrganizationLifetime();
		const current = () => sameOrganization() && generation === this.#generation && eventsSerial === this.#eventsSerial;
		try {
			const reads = events.flatMap((span) => planCalendarRangeReads({}, { events: span }));
			const rangeDataSets = await Promise.all(reads.map((read) => this.#loadRange(orgId, read)));
			if (!current()) return 'abandoned';
			if (rangeDataSets.some((rangeData) => rangeData.projection?.kind !== 'loaded')) return 'failed';
			rangeDataSets.forEach((rangeData) => this.#applyProjection(rangeData));
			return 'read';
		} catch {
			return current() ? 'failed' : 'abandoned';
		}
	}

	#statusOf(coverage: CalendarCoverage): CalendarRangeStatus {
		if (covers(this.#held, coverage)) return 'ready';
		return this.#failedFor(coverage) ? 'error' : 'loading';
	}

	/**
	 * The matrix or the Events region keeps rows read before the workspace refreshed, but reading them again failed.
	 * Each region is checked alone, since either may show while the other has never been read. A failed refresh of
	 * the workspace itself already says so.
	 */
	#refreshFailed(coverage: CalendarCoverage): boolean {
		const { state } = this.#options.workspace;
		if (state.status === 'ready' && state.refresh === 'failed') return false;
		const regions = [withoutEvents(coverage), coverage.events ? { events: coverage.events } : {}];
		return regions.some((region) => covers(this.#held, region) && this.#failedFor(region));
	}

	/** Whether a failed read covered days of `coverage` that no read has answered since the refresh. */
	#failedFor(coverage: CalendarCoverage): boolean {
		const failed = spansOf(this.#failed);
		return CALENDAR_RANGE_COLLECTIONS.some((collection) => {
			const range = coverage[collection];
			if (!range) return false;
			return missing(this.#current[collection], range).some((gap) =>
				(failed[collection] ?? []).some((span) => overlaps(span, gap))
			);
		});
	}

	#retry(coverage: CalendarCoverage): void {
		this.#failed = this.#failed.filter(
			(read) =>
				!read.collections.some((collection) => {
					const range = coverage[collection];
					return range && overlaps(read, range);
				})
		);
	}

	/** The reads that answer every need's unread days, leaving out days already asked for or waiting for a retry. */
	#plan(): CalendarRangeRequest[] {
		const failed = spansOf(this.#failed);
		let asked = spansOf(this.#reading.map((read) => read.request));
		const gaps: { collection: CalendarRangeCollection; span: CalendarBufferedRange }[] = [];
		for (const need of this.#needs) {
			const coverage = need();
			if (!coverage) continue;
			for (const collection of CALENDAR_RANGE_COLLECTIONS) {
				const range = coverage[collection];
				if (!range) continue;
				for (const gap of missing(this.#current[collection], range)) {
					for (const span of missing(asked[collection], gap).flatMap((part) => missing(failed[collection], part))) {
						gaps.push({ collection, span });
						asked = withRead(asked, span, [collection]);
					}
				}
			}
		}
		return readsFor(gaps);
	}

	#start(orgId: string, requests: CalendarRangeRequest[]): void {
		const reads = requests.map((request) => ({ orgId, request, generation: this.#generation }));
		this.#reading = [...this.#reading, ...reads];
		this.#queue.push(...reads);
		this.#pump();
	}

	#pump(): void {
		while (this.#inFlight < MAX_READS_IN_FLIGHT) {
			const read = this.#queue.shift();
			if (!read) return;
			this.#inFlight += 1;
			void this.#read(read).finally(() => {
				this.#inFlight -= 1;
				this.#pump();
			});
		}
	}

	async #read(read: RangeRead): Promise<void> {
		const { orgId } = read;
		const sameOrganization = stillInOrganizationLifetime();
		const current = () => read.generation === this.#generation && sameOrganization();
		const snapshot = beginCalendarRangeRead();
		try {
			const rangeData = await this.#loadRange(orgId, read.request);
			if (!current()) return;
			mergeCalendarRangeIntoStores(orgId, rangeData, snapshot);
			// A refused projection waits for a retry rather than reading again on every pass.
			const projectionFailed = rangeData.projection?.kind === 'failed';
			this.#applyProjection(rangeData);
			const answered = read.request.collections.filter((collection) => !projectionFailed || collection !== 'events');
			this.#held = withRead(this.#held, read.request, answered);
			this.#current = withRead(this.#current, read.request, answered);
			if (projectionFailed) this.#failed = [...this.#failed, { ...read.request, collections: ['events'] }];
		} catch {
			if (current()) this.#failed = [...this.#failed, read.request];
		} finally {
			snapshot.close();
			if (read.generation === this.#generation) this.#reading = this.#reading.filter((other) => other !== read);
		}
	}

	#applyProjection(rangeData: CalendarRangeData): void {
		if (rangeData.projection?.kind !== 'loaded') return;
		this.projection = replaceProjectionRange(this.projection, rangeData, rangeData.projection);
		this.taskingFacts = mergeTaskingFacts(this.taskingFacts, rangeData.projection.facts);
	}

	/**
	 * A refreshed workspace is current only for the dates it carries. Every other held day stays on screen and is read
	 * again when a need shows it; replies to reads asked before the refresh may predate it and are dropped.
	 */
	#revalidate(carried: CarriedRange): void {
		const carry = (spans: Spans) =>
			withRead(withRead(spans, carried.availabilityRange, ['availability']), carried, ['assignments']);
		this.#generation += 1;
		this.#queue = [];
		this.#held = carry(this.#held);
		this.#current = carry({});
		this.#reading = [];
		this.#failed = [];
	}

	#reset(): void {
		this.#generation += 1;
		this.#scope += 1;
		this.#queue = [];
		this.#held = {};
		this.#current = {};
		this.#reading = [];
		this.#failed = [];
		this.projection = EMPTY_PROJECTION;
		this.taskingFacts = EMPTY_TASKING_FACTS;
	}
}
