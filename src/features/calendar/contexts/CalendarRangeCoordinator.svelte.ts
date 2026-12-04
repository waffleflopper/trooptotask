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
	workspace: { readonly state: LaneWorkspaceState<{ data: CarriedRange }> };
	shell: () => { org: { id: string }; member?: { capabilityMap: CapabilityMap } } | null | undefined;
	loadRange?: typeof loadCalendarRange;
}

export type CalendarRangeStatus = 'ready' | 'loading' | 'error';

export interface CalendarRangeNeed {
	readonly matrixStatus: CalendarRangeStatus;
	readonly heldRereadFailed: boolean;
	readonly eventsStatus: CalendarRangeStatus;
	retry(): void;
}

type DisjointSpans = Partial<Record<CalendarRangeCollection, readonly CalendarBufferedRange[]>>;

interface RangeRead {
	orgId: string;
	request: CalendarRangeRequest;
	refreshEpoch: number;
	sameOrganization: () => boolean;
}

const MAX_READS_IN_FLIGHT = 2;

async function atMostReadsInFlight<T, R>(
	items: readonly T[],
	load: (item: T) => Promise<R>,
	current: () => boolean
): Promise<R[]> {
	const results: R[] = [];
	let next = 0;
	const reader = async () => {
		while (next < items.length && current()) {
			const index = next++;
			try {
				results[index] = await load(items[index]);
			} catch (error) {
				next = items.length;
				throw error;
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(MAX_READS_IN_FLIGHT, items.length) }, reader));
	return results;
}

const overlaps = (a: CalendarBufferedRange, b: CalendarBufferedRange) =>
	a.rangeStart <= b.rangeEnd && b.rangeStart <= a.rangeEnd;

const touches = (a: CalendarBufferedRange, b: CalendarBufferedRange) =>
	toDayNumber(a.rangeStart) <= toDayNumber(b.rangeEnd) + 1 && toDayNumber(b.rangeStart) <= toDayNumber(a.rangeEnd) + 1;

function missing(spans: readonly CalendarBufferedRange[] | undefined, range: CalendarBufferedRange) {
	return (spans ?? []).reduce<CalendarBufferedRange[]>(
		(gaps, span) => gaps.flatMap((gap) => getCalendarRangeGaps(span, gap)),
		[range]
	);
}

function withRead(
	spans: DisjointSpans,
	read: CalendarBufferedRange,
	collections: readonly CalendarRangeCollection[]
): DisjointSpans {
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

function spansOf(reads: readonly CalendarRangeRequest[]): DisjointSpans {
	return reads.reduce<DisjointSpans>((spans, read) => withRead(spans, read, read.collections), {});
}

function covers(spans: DisjointSpans, coverage: CalendarCoverage): boolean {
	return CALENDAR_RANGE_COLLECTIONS.every((collection) => {
		const range = coverage[collection];
		return !range || missing(spans[collection], range).length === 0;
	});
}

function matrixCoverage({ events: _events, ...coverage }: CalendarCoverage): CalendarCoverage {
	return coverage;
}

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
	projection = $state.raw<CalendarProjection>(EMPTY_PROJECTION);
	taskingFacts = $state.raw<CalendarTaskingFacts>(EMPTY_TASKING_FACTS);

	#held = $state.raw<DisjointSpans>({});
	#readSinceRefresh = $state.raw<DisjointSpans>({});
	#reading = $state.raw<RangeRead[]>([]);
	#failed = $state.raw<CalendarRangeRequest[]>([]);
	#needs = $state.raw<(() => CalendarCoverage | null)[]>([]);

	#refreshEpoch = 0;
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
			untrack(() => (carried ? this.#keepHeldAndCarry(carried) : this.#reset()));
		});
		$effect(() => {
			const orgId = this.#orgId;
			if (!orgId) return;
			const reads = this.#plan();
			if (reads.length > 0) untrack(() => this.#start(orgId, reads));
		});
		$effect(() => () => this.#leave());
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
		const matrixStatus = (): CalendarRangeStatus => {
			const needed = coverage();
			return needed ? this.#statusOf(matrixCoverage(needed)) : 'loading';
		};
		const heldRereadFailed = () => {
			const needed = coverage();
			return needed ? this.#heldRereadFailed(needed) : false;
		};
		const eventsStatus = (): CalendarRangeStatus => {
			const needed = coverage();
			if (!needed) return 'loading';
			return needed.events ? this.#statusOf({ events: needed.events }) : 'ready';
		};
		const retry = () => {
			const needed = untrack(coverage);
			if (needed) this.#retry(needed);
		};
		return {
			get matrixStatus() {
				return matrixStatus();
			},
			get heldRereadFailed() {
				return heldRereadFailed();
			},
			get eventsStatus() {
				return eventsStatus();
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
	 * Organization, its access changed or the workspace refreshed; a failed read leaves the stores as they were.
	 */
	rereadAssignments(range: CalendarBufferedRange): Promise<RereadResult> {
		const orgId = untrack(() => this.#orgId);
		if (!orgId) return Promise.resolve('abandoned');
		const generation = this.#refreshEpoch;
		return rereadOrganizationAssignments(orgId, range, {
			isCurrent: () => generation === this.#refreshEpoch && this.#stillReads(orgId),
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
		const generation = this.#refreshEpoch;
		const eventsSerial = ++this.#eventsSerial;
		const sameOrganization = stillInOrganizationLifetime();
		const current = () =>
			sameOrganization() &&
			generation === this.#refreshEpoch &&
			eventsSerial === this.#eventsSerial &&
			this.#stillReads(orgId);
		try {
			const reads = events.flatMap((span) => planCalendarRangeReads({}, { events: span }));
			const rangeDataSets = await atMostReadsInFlight(reads, (read) => this.#loadRange(orgId, read), current);
			if (!current()) return 'abandoned';
			if (rangeDataSets.some((rangeData) => rangeData.projection?.kind !== 'loaded')) return 'failed';
			rangeDataSets.forEach((rangeData) => this.#applyProjection(rangeData));
			return 'read';
		} catch {
			return current() ? 'failed' : 'abandoned';
		}
	}

	#stillReads(orgId: string): boolean {
		return untrack(() => this.#orgId) === orgId;
	}

	#statusOf(coverage: CalendarCoverage): CalendarRangeStatus {
		if (covers(this.#held, coverage)) return 'ready';
		return this.#failedFor(coverage) ? 'error' : 'loading';
	}

	get #workspaceRefreshFailed(): boolean {
		const { state } = this.#options.workspace;
		return state.status === 'ready' && state.refresh === 'failed';
	}

	#heldRereadFailed(coverage: CalendarCoverage): boolean {
		if (this.#workspaceRefreshFailed) return false;
		const regions = [matrixCoverage(coverage), coverage.events ? { events: coverage.events } : {}];
		return regions.some((region) => covers(this.#held, region) && this.#failedFor(region));
	}

	#failedFor(coverage: CalendarCoverage): boolean {
		const failed = spansOf(this.#failed);
		return CALENDAR_RANGE_COLLECTIONS.some((collection) => {
			const range = coverage[collection];
			if (!range) return false;
			return missing(this.#readSinceRefresh[collection], range).some((gap) =>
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
				for (const gap of missing(this.#readSinceRefresh[collection], range)) {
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
		const sameOrganization = stillInOrganizationLifetime();
		const refreshEpoch = this.#refreshEpoch;
		const reads = requests.map((request) => ({ orgId, request, refreshEpoch, sameOrganization }));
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
				if (read.refreshEpoch === this.#refreshEpoch) this.#inFlight -= 1;
				this.#pump();
			});
		}
	}

	async #read(read: RangeRead): Promise<void> {
		const { orgId } = read;
		const current = () =>
			read.refreshEpoch === this.#refreshEpoch && read.sameOrganization() && this.#stillReads(orgId);
		const eventsSerial = this.#eventsSerial;
		// Events read before a Tasking write may show its old state, so those days are read again instead.
		const eventsAnswered = () => eventsSerial === this.#eventsSerial;
		const snapshot = beginCalendarRangeRead();
		try {
			const rangeData = await this.#loadRange(orgId, read.request);
			if (!current()) return;
			mergeCalendarRangeIntoStores(orgId, rangeData, snapshot);
			const eventsRead = eventsAnswered();
			const projectionFailed = rangeData.projection?.kind === 'failed';
			if (eventsRead) this.#applyProjection(rangeData);
			const answered = read.request.collections.filter(
				(collection) => collection !== 'events' || (eventsRead && !projectionFailed)
			);
			this.#held = withRead(this.#held, read.request, answered);
			this.#readSinceRefresh = withRead(this.#readSinceRefresh, read.request, answered);
			if (eventsRead && projectionFailed) this.#holdRefusedEventsForRetry(read.request);
		} catch {
			const collections = read.request.collections.filter((collection) => collection !== 'events' || eventsAnswered());
			if (current() && collections.length > 0) this.#failed = [...this.#failed, { ...read.request, collections }];
		} finally {
			snapshot.close();
			if (read.refreshEpoch === this.#refreshEpoch) this.#reading = this.#reading.filter((other) => other !== read);
		}
	}

	#holdRefusedEventsForRetry(request: CalendarRangeRequest): void {
		this.#failed = [...this.#failed, { ...request, collections: ['events'] }];
	}

	#applyProjection(rangeData: CalendarRangeData): void {
		if (rangeData.projection?.kind !== 'loaded') return;
		this.projection = replaceProjectionRange(this.projection, rangeData, rangeData.projection);
		this.taskingFacts = mergeTaskingFacts(this.taskingFacts, rangeData.projection.facts);
	}

	#dropOutstandingReads(): void {
		this.#refreshEpoch += 1;
		this.#queue = [];
		this.#inFlight = 0;
	}

	#keepHeldAndCarry(carried: CarriedRange): void {
		const carry = (spans: DisjointSpans) =>
			withRead(withRead(spans, carried.availabilityRange, ['availability']), carried, ['assignments']);
		this.#dropOutstandingReads();
		this.#held = carry(this.#held);
		this.#readSinceRefresh = carry({});
		this.#reading = [];
		this.#failed = [];
	}

	#reset(): void {
		this.#dropOutstandingReads();
		this.#held = {};
		this.#readSinceRefresh = {};
		this.#reading = [];
		this.#failed = [];
		this.projection = EMPTY_PROJECTION;
		this.taskingFacts = EMPTY_TASKING_FACTS;
	}

	#leave(): void {
		this.#dropOutstandingReads();
	}
}
