import type { CalendarBootstrap, CalendarRangeData } from '$features/calendar/calendar.types';
import { untrack } from 'svelte';
import { capabilityMeets, type CapabilityMap } from '$lib/access/memberAccessShape';
import { organizationLifetime, stillInOrganizationLifetime } from '$lib/stores/core';
import { toDayNumber } from '$lib/utils/dayNumber';
import type { LaneWorkspaceState } from '$lib/utils/laneWorkspace.svelte';
import {
	CALENDAR_RANGE_COLLECTIONS,
	chunkCalendarReadRange,
	getCalendarRangeGaps,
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
	mergeCalendarRangeIntoStores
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

/** What a caller waiting on a reread hears. `abandoned`: the Organization or access changed, or the Calendar was left. */
export type RereadResult = 'read' | 'failed' | 'abandoned';

/** Days of the collections the stores hold; Events live in the coordinator's projection, not in a store. */
export type CalendarStoreCoverage = Partial<Record<Exclude<CalendarRangeCollection, 'events'>, CalendarBufferedRange>>;

type DisjointSpans = Partial<Record<CalendarRangeCollection, readonly CalendarBufferedRange[]>>;

type Gap = { collection: CalendarRangeCollection; span: CalendarBufferedRange };

/**
 * How far a write reaches in each collection. Events replies carry Organization-wide Tasking facts, so a Tasking write
 * can change Events on any day; a save or a refused fill changes availability or assignments only on the days written.
 */
const REACH = {
	events: 'organization',
	availability: 'days',
	assignments: 'days'
} as const satisfies Record<CalendarRangeCollection, 'organization' | 'days'>;

interface RereadIntent {
	readonly coverage: CalendarCoverage;
	/** Days no reply carrying this reread has applied yet. */
	remaining: DisjointSpans;
	/** Resolves the caller once; later calls do nothing. */
	readonly settle: (result: RereadResult) => void;
}

type ReadJob =
	| { readonly kind: 'need'; readonly request: CalendarRangeRequest }
	| { readonly kind: 'reread'; readonly request: CalendarRangeRequest; readonly carries: RereadIntent[] };

interface Attempt {
	readonly job: ReadJob;
	readonly orgId: string;
	readonly epoch: number;
	readonly sameOrganization: () => boolean;
	/** Collections a later reread took over: the reply applies none of them, so their days are read again. */
	readonly superseded: CalendarRangeCollection[];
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

function withoutRead(
	spans: DisjointSpans,
	read: CalendarBufferedRange,
	collections: readonly CalendarRangeCollection[]
): DisjointSpans {
	const next = { ...spans };
	for (const collection of collections) {
		next[collection] = (next[collection] ?? []).flatMap((span) => getCalendarRangeGaps(read, span));
	}
	return next;
}

function within(spans: readonly CalendarBufferedRange[] | undefined, range: CalendarBufferedRange) {
	return (spans ?? []).flatMap((span) =>
		overlaps(span, range)
			? [
					{
						rangeStart: span.rangeStart > range.rangeStart ? span.rangeStart : range.rangeStart,
						rangeEnd: span.rangeEnd < range.rangeEnd ? span.rangeEnd : range.rangeEnd
					}
				]
			: []
	);
}

function spansOf(reads: readonly CalendarRangeRequest[]): DisjointSpans {
	return reads.reduce<DisjointSpans>((spans, read) => withRead(spans, read, read.collections), {});
}

function gapsOf(coverage: CalendarCoverage): Gap[] {
	return CALENDAR_RANGE_COLLECTIONS.flatMap((collection) => {
		const span = coverage[collection];
		return span ? [{ collection, span }] : [];
	});
}

function spansOfCoverage(coverage: CalendarCoverage): DisjointSpans {
	return Object.fromEntries(gapsOf(coverage).map(({ collection, span }) => [collection, [span]]));
}

function isEmpty(spans: DisjointSpans): boolean {
	return CALENDAR_RANGE_COLLECTIONS.every((collection) => !spans[collection]?.length);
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

/** The only read planner: overlapping gaps share one read across collections, in spans of at most 366 days. */
function readsFor(gaps: readonly Gap[]): CalendarRangeRequest[] {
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
 * Reads `request` into the stores. The snapshot opens as the request leaves and stays open across the wait, so saves
 * confirmed meanwhile stay applied. `eligible` is asked once the reply arrives: null applies nothing.
 */
async function readIntoStores(
	orgId: string,
	request: CalendarRangeRequest,
	loadRange: typeof loadCalendarRange,
	eligible: () => readonly CalendarRangeCollection[] | null
): Promise<{ data: CalendarRangeData; applied: readonly CalendarRangeCollection[] } | null> {
	const snapshot = beginCalendarRangeRead();
	try {
		const data = await loadRange(orgId, request);
		const applied = eligible();
		if (!applied) return null;
		mergeCalendarRangeIntoStores(orgId, data, snapshot, applied);
		return { data, applied };
	} finally {
		snapshot.close();
	}
}

/**
 * Reads `coverage` fresh into the Calendar stores where no Range coordinator is mounted, such as the Dashboard. Nothing
 * is applied once the user has left the Organization or `isCurrent` turns false; a failed read leaves the stores as
 * they were.
 */
export async function rereadCalendarRange({
	orgId,
	coverage,
	isCurrent,
	loadRange = loadCalendarRange
}: {
	orgId: string;
	coverage: CalendarStoreCoverage;
	isCurrent: () => boolean;
	loadRange?: typeof loadCalendarRange;
}): Promise<RereadResult> {
	const sameOrganization = untrack(stillInOrganizationLifetime);
	const current = () => sameOrganization() && isCurrent();
	const requests = readsFor(gapsOf(coverage));
	try {
		const replies = await atMostReadsInFlight(
			requests,
			(request) => readIntoStores(orgId, request, loadRange, () => (current() ? request.collections : null)),
			current
		);
		return current() && replies.filter(Boolean).length === requests.length ? 'read' : 'abandoned';
	} catch {
		return current() ? 'failed' : 'abandoned';
	}
}

/**
 * The Calendar Lane workspace's date ranges beyond the months it carries, and the only reader of Calendar days under
 * the Calendar layout. Every component declares the days it shows with `need`; the coordinator reads the days no read
 * has answered since the workspace last refreshed, once for all needs, and fills the lane's stores. A caller that must
 * see given days fresh, such as after a write whose reply was lost or refused, asks with `reread`.
 *
 * A refresh in the same scope keeps every held day on screen and reads it again when a need still shows it. A change
 * of Organization or access, which empties the workspace, forgets every day and drops the replies still on their way.
 */
export class CalendarRangeCoordinator {
	projection = $state.raw<CalendarProjection>(EMPTY_PROJECTION);
	taskingFacts = $state.raw<CalendarTaskingFacts>(EMPTY_TASKING_FACTS);

	#held = $state.raw<DisjointSpans>({});
	#readSinceRefresh = $state.raw<DisjointSpans>({});
	/** Jobs of the current epoch waiting for a transport; rereads leave before needs. */
	#queue = $state.raw<ReadJob[]>([]);
	/** Attempts of the current epoch on their way. */
	#active = $state.raw<Attempt[]>([]);
	#failed = $state.raw<CalendarRangeRequest[]>([]);
	#needs = $state.raw<(() => CalendarCoverage | null)[]>([]);

	#epoch = 0;
	/** Unsettled rereads, oldest first. */
	#intents: RereadIntent[] = [];
	/** Transports on their way, whatever their epoch: a slot frees only when its transport settles. */
	#inFlight = 0;
	#sameOrganization: () => boolean;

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
		this.#sameOrganization = untrack(stillInOrganizationLifetime);
		$effect(() => {
			const carried = this.#carried;
			untrack(() => (carried ? this.#keepHeldAndCarry(carried) : this.#reset()));
		});
		$effect(() => {
			organizationLifetime();
			untrack(() => {
				if (!this.#sameOrganization()) this.#abandonRereads();
			});
		});
		$effect(() => {
			const orgId = this.#orgId;
			if (!orgId) return;
			const requests = this.#plan();
			if (requests.length > 0) {
				untrack(() => this.#enqueue(requests.map((request) => ({ kind: 'need', request }))));
			}
		});
		$effect(() => () => untrack(() => this.#leave()));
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
	 * Reads `coverage` fresh, held or not, ahead of every need, and holds its days once read. A same-scope refresh
	 * reads it again rather than giving up; its reply applies even after the asking component has gone, so the caller
	 * checks its own mounted state afterwards. A failure is the caller's alone: no need reports it. Rereading Events
	 * also counts every held Events day outside `coverage` as unread, so a need showing one reads it again.
	 */
	reread(coverage: CalendarCoverage): Promise<RereadResult> {
		return untrack(() => {
			const gaps = gapsOf(coverage);
			if (gaps.length === 0) return Promise.resolve<RereadResult>('read');
			if (!this.#orgId || !this.#sameOrganization()) return Promise.resolve<RereadResult>('abandoned');
			const { promise, resolve } = Promise.withResolvers<RereadResult>();
			const intent: RereadIntent = {
				coverage,
				remaining: spansOfCoverage(coverage),
				settle: (result) => {
					if (!this.#intents.includes(intent)) return;
					this.#intents = this.#intents.filter((other) => other !== intent);
					resolve(result);
				}
			};
			this.#intents = [...this.#intents, intent];
			this.#markUnreadOutside(coverage);
			this.#planRereads();
			this.#pump();
			return promise;
		});
	}

	rereadAssignments(range: CalendarBufferedRange): Promise<RereadResult> {
		return this.reread({ assignments: range });
	}

	async rereadEvents(): Promise<RereadResult> {
		const events = untrack(() => this.#held.events) ?? [];
		const results = await Promise.all(events.map((span) => this.reread({ events: span })));
		return results.find((result) => result !== 'read') ?? 'read';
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

	/** The days queued or on their way, all of them or only those of reads carrying one reread. */
	#asked(carrying?: RereadIntent): DisjointSpans {
		const jobs = [...this.#queue, ...this.#active.map(({ job }) => job)];
		return spansOf(
			jobs
				.filter((job) => !carrying || (job.kind === 'reread' && job.carries.includes(carrying)))
				.map(({ request }) => request)
		);
	}

	#plan(): CalendarRangeRequest[] {
		const failed = spansOf(this.#failed);
		let asked = this.#asked();
		const gaps: Gap[] = [];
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

	/** Queues, in the order asked, a read of every remaining day of each reread that no read carrying it still asks for. */
	#planRereads(): void {
		const jobs: ReadJob[] = [];
		for (const intent of this.#intents) {
			const asked = this.#asked(intent);
			const gaps = CALENDAR_RANGE_COLLECTIONS.flatMap((collection) =>
				(intent.remaining[collection] ?? []).flatMap((span) =>
					missing(asked[collection], span).map((gap) => ({ collection, span: gap }))
				)
			);
			for (const request of readsFor(gaps)) jobs.push({ kind: 'reread', request, carries: [intent] });
		}
		if (jobs.length > 0) this.#enqueue(jobs);
	}

	#markUnreadOutside(coverage: CalendarCoverage): void {
		let readSinceRefresh = this.#readSinceRefresh;
		for (const { collection, span } of gapsOf(coverage)) {
			if (REACH[collection] === 'organization') {
				readSinceRefresh = { ...readSinceRefresh, [collection]: within(readSinceRefresh[collection], span) };
			}
		}
		this.#readSinceRefresh = readSinceRefresh;
	}

	#enqueue(jobs: readonly ReadJob[]): void {
		this.#queue = [...this.#queue, ...jobs];
		this.#pump();
	}

	#pump(): void {
		while (this.#inFlight < MAX_READS_IN_FLIGHT) {
			const orgId = this.#orgId;
			if (!orgId || !this.#sameOrganization()) return;
			const job = this.#queue.find((queued) => queued.kind === 'reread') ?? this.#queue[0];
			if (!job) return;
			this.#queue = this.#queue.filter((queued) => queued !== job);
			const attempt: Attempt = {
				job,
				orgId,
				epoch: this.#epoch,
				sameOrganization: this.#sameOrganization,
				superseded: []
			};
			if (job.kind === 'reread') this.#supersedeOlder(job);
			this.#active = [...this.#active, attempt];
			this.#inFlight += 1;
			void this.#read(attempt).finally(() => {
				this.#inFlight -= 1;
				this.#pump();
			});
		}
	}

	/**
	 * A reread leaving takes its collections over from every attempt already on its way that it reaches: over
	 * overlapping days, or over any days for an Organization-wide collection. An older reread's callers then wait on
	 * the newer one instead of reading their days again, which would in turn take them over from the newer one.
	 */
	#supersedeOlder(job: Extract<ReadJob, { kind: 'reread' }>): void {
		for (const older of this.#active) {
			const taken = job.request.collections.filter(
				(collection) =>
					older.job.request.collections.includes(collection) &&
					!older.superseded.includes(collection) &&
					(REACH[collection] === 'organization' || overlaps(older.job.request, job.request))
			);
			if (taken.length === 0) continue;
			older.superseded.push(...taken);
			if (older.job.kind !== 'reread') continue;
			for (const intent of older.job.carries) {
				if (!job.carries.includes(intent)) job.carries.push(intent);
				for (const collection of taken) {
					if (REACH[collection] === 'organization') {
						intent.remaining = { ...intent.remaining, [collection]: within(intent.remaining[collection], job.request) };
					}
				}
			}
		}
	}

	#current(attempt: Attempt): boolean {
		return attempt.epoch === this.#epoch && attempt.sameOrganization() && this.#orgId === attempt.orgId;
	}

	async #read(attempt: Attempt): Promise<void> {
		const { request } = attempt.job;
		const applicable = () =>
			untrack(() =>
				this.#current(attempt)
					? request.collections.filter((collection) => !attempt.superseded.includes(collection))
					: null
			);
		let reply: Awaited<ReturnType<typeof readIntoStores>>;
		try {
			reply = await readIntoStores(attempt.orgId, request, this.#loadRange, applicable);
		} catch {
			untrack(() => this.#settleFailed(attempt));
			return;
		}
		untrack(() => (reply ? this.#landed(attempt, reply.data, reply.applied) : this.#dropped(attempt)));
	}

	#landed(attempt: Attempt, data: CalendarRangeData, applied: readonly CalendarRangeCollection[]): void {
		this.#active = this.#active.filter((other) => other !== attempt);
		const { job } = attempt;
		const eventsRefused = applied.includes('events') && data.projection?.kind === 'failed';
		const answered = applied.filter((collection) => collection !== 'events' || !eventsRefused);
		if (answered.includes('events')) this.#applyProjection(data);
		this.#held = withRead(this.#held, job.request, answered);
		this.#readSinceRefresh = withRead(this.#readSinceRefresh, job.request, answered);
		if (job.kind === 'need') {
			if (eventsRefused) this.#failed = [...this.#failed, { ...job.request, collections: ['events'] }];
			return;
		}
		for (const intent of job.carries) {
			if (eventsRefused && intent.coverage.events && overlaps(intent.coverage.events, job.request)) {
				intent.settle('failed');
				continue;
			}
			intent.remaining = withoutRead(intent.remaining, job.request, answered);
			if (isEmpty(intent.remaining)) intent.settle('read');
		}
		this.#planRereads();
	}

	#settleFailed(attempt: Attempt): void {
		if (!this.#current(attempt)) return this.#dropped(attempt);
		this.#active = this.#active.filter((other) => other !== attempt);
		const { job } = attempt;
		const collections = job.request.collections.filter((collection) => !attempt.superseded.includes(collection));
		if (job.kind === 'need') {
			if (collections.length > 0) this.#failed = [...this.#failed, { ...job.request, collections }];
			return;
		}
		if (collections.length > 0) for (const intent of job.carries) intent.settle('failed');
		this.#planRereads();
	}

	#dropped(attempt: Attempt): void {
		if (!attempt.sameOrganization()) this.#abandonRereads();
		if (attempt.epoch !== this.#epoch) return;
		this.#active = this.#active.filter((other) => other !== attempt);
		this.#planRereads();
	}

	#applyProjection(rangeData: CalendarRangeData): void {
		if (rangeData.projection?.kind !== 'loaded') return;
		this.projection = replaceProjectionRange(this.projection, rangeData, rangeData.projection);
		this.taskingFacts = mergeTaskingFacts(this.taskingFacts, rangeData.projection.facts);
	}

	#abandonRereads(): void {
		for (const intent of this.#intents) intent.settle('abandoned');
	}

	#nextEpoch(): void {
		this.#epoch += 1;
		this.#queue = [];
		this.#active = [];
		this.#failed = [];
	}

	#keepHeldAndCarry(carried: CarriedRange): void {
		const carry = (spans: DisjointSpans) =>
			withRead(withRead(spans, carried.availabilityRange, ['availability']), carried, ['assignments']);
		this.#nextEpoch();
		this.#held = carry(this.#held);
		this.#readSinceRefresh = carry({});
		for (const intent of this.#intents) {
			intent.remaining = spansOfCoverage(intent.coverage);
		}
		this.#planRereads();
	}

	#reset(): void {
		this.#abandonRereads();
		this.#nextEpoch();
		this.#sameOrganization = stillInOrganizationLifetime();
		this.#held = {};
		this.#readSinceRefresh = {};
		this.projection = EMPTY_PROJECTION;
		this.taskingFacts = EMPTY_TASKING_FACTS;
	}

	#leave(): void {
		this.#abandonRereads();
		this.#nextEpoch();
	}
}
