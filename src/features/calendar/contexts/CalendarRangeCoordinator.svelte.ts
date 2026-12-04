import type { CalendarBootstrap, CalendarRangeData } from '$features/calendar/calendar.types';
import { untrack } from 'svelte';
import { capabilityMeets, type CapabilityMap } from '$lib/access/memberAccessShape';
import { organizationLifetime, stillInOrganizationLifetime } from '$lib/stores/core';
import { isDateOnly } from '$lib/utils/dates';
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
 * How far a reread reaches in each collection. `supersedes`: which replies already on their way when the reread is asked
 * may no longer apply: every one of the collection, or those over the days asked. Events replies carry
 * Organization-wide Tasking facts, and an availability row spans several days, so a reply over other days can still
 * carry what the write changed; assignments and special days are per day. `marksUnread`: whether held days of the
 * collection outside the reread count as unread too, which only the Organization-wide Tasking facts call for.
 */
const REACH = {
	events: { supersedes: 'collection', marksUnread: true },
	availability: { supersedes: 'collection', marksUnread: false },
	assignments: { supersedes: 'days', marksUnread: false }
} as const satisfies Record<CalendarRangeCollection, { supersedes: 'collection' | 'days'; marksUnread: boolean }>;

interface RereadIntent {
	readonly coverage: CalendarCoverage;
	/** Days no reply sent since the reread was asked has applied yet. */
	remaining: DisjointSpans;
	/** Resolves the caller once; later calls do nothing. */
	readonly settle: (result: RereadResult) => void;
}

interface ReadJob {
	readonly kind: 'need' | 'reread';
	readonly request: CalendarRangeRequest;
}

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
		return span && isDateOnly(span.rangeStart) && isDateOnly(span.rangeEnd) && span.rangeStart <= span.rangeEnd
			? [{ collection, span }]
			: [];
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
 * Reads `request` into the stores and says whether the reply applied. The snapshot opens as the request leaves and
 * stays open across the wait, so saves confirmed meanwhile stay applied. Once the reply arrives, `applicable` names the
 * collections to merge, null for none, and `landed` hears what merged, all in one step so no refresh falls between.
 */
async function readIntoStores(
	orgId: string,
	request: CalendarRangeRequest,
	loadRange: typeof loadCalendarRange,
	applicable: () => readonly CalendarRangeCollection[] | null,
	landed?: (data: CalendarRangeData, applied: readonly CalendarRangeCollection[]) => void
): Promise<boolean> {
	const snapshot = beginCalendarRangeRead();
	try {
		const data = await loadRange(orgId, request);
		const applied = applicable();
		if (!applied) return false;
		mergeCalendarRangeIntoStores(orgId, data, snapshot, applied);
		landed?.(data, applied);
		return true;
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
		return current() && replies.every(Boolean) ? 'read' : 'abandoned';
	} catch {
		return current() ? 'failed' : 'abandoned';
	}
}

/**
 * The Calendar Lane workspace's date ranges beyond the months it carries, and the only reader of Calendar days under
 * the Calendar layout. Every component declares the days it shows with `need`; the coordinator reads the days no read
 * has answered since the workspace last refreshed, once for all needs, and fills the lane's stores. A caller that must
 * see given days fresh, such as after a write whose reply was lost or refused, asks with `reread`: every reply already
 * on its way that the reread reaches stops applying, and any reply sent after it answers it.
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
	 * Reads `coverage` fresh, held or not, ahead of every need, and holds its days once read. Call it after the write it
	 * follows: replies already on their way that `REACH` says the write may have changed stop applying, and their days
	 * are read again. A same-scope refresh reads it again rather than giving up; its reply applies even after the asking
	 * component has gone, so the caller checks its own mounted state afterwards. A failure is the caller's alone: no need
	 * reports it. Rereading Events also counts every held Events day outside `coverage` as unread, so a need showing one
	 * reads it again. A span that ends before it starts, or names no date, covers no days.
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
			this.#supersede(gaps);
			this.#markUnreadOutside(gaps);
			this.#planRereads();
			this.#pump();
			return promise;
		});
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

	/** The reads on their way whose replies may still apply, without the collections a reread took over. */
	#onTheirWay(): CalendarRangeRequest[] {
		return this.#active.map(({ job: { request }, superseded }) => ({
			...request,
			collections: request.collections.filter((collection) => !superseded.includes(collection))
		}));
	}

	#plan(): CalendarRangeRequest[] {
		const failed = spansOf(this.#failed);
		let asked = spansOf([...this.#queue.map(({ request }) => request), ...this.#onTheirWay()]);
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

	/**
	 * Queues, in the order asked and ahead of every need, a read of each unsettled reread's remaining days that no read
	 * on its way still asks for. Every such read left after the reread was asked, or it would have been taken over, so
	 * its reply answers the reread. Rereads no longer waiting drop their queued reads, and while any reread waits, the
	 * queued needs plan again around it so no day is asked twice.
	 */
	#planRereads(): void {
		const jobs: ReadJob[] = [];
		let asked = spansOf(this.#onTheirWay());
		for (const intent of this.#intents) {
			const gaps = CALENDAR_RANGE_COLLECTIONS.flatMap((collection) =>
				(intent.remaining[collection] ?? []).flatMap((span) =>
					missing(asked[collection], span).map((gap) => ({ collection, span: gap }))
				)
			);
			for (const request of readsFor(gaps)) {
				jobs.push({ kind: 'reread', request });
				asked = withRead(asked, request, request.collections);
			}
		}
		this.#queue = jobs.length > 0 ? jobs : this.#queue.filter((job) => job.kind === 'need');
	}

	#supersede(gaps: readonly Gap[]): void {
		for (const attempt of this.#active) {
			for (const { collection, span } of gaps) {
				if (!attempt.job.request.collections.includes(collection) || attempt.superseded.includes(collection)) continue;
				if (REACH[collection].supersedes === 'collection' || overlaps(attempt.job.request, span)) {
					attempt.superseded.push(collection);
				}
			}
		}
		// `superseded` grows in place; a new list tells the needs to plan the superseded days again.
		this.#active = [...this.#active];
	}

	#markUnreadOutside(gaps: readonly Gap[]): void {
		let readSinceRefresh = this.#readSinceRefresh;
		for (const { collection, span } of gaps) {
			if (REACH[collection].marksUnread) {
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
			const [job, ...rest] = this.#queue;
			if (!job) return;
			this.#queue = rest;
			const attempt: Attempt = {
				job,
				orgId,
				epoch: this.#epoch,
				sameOrganization: this.#sameOrganization,
				superseded: []
			};
			this.#active = [...this.#active, attempt];
			this.#inFlight += 1;
			void this.#read(attempt).finally(() => {
				this.#inFlight -= 1;
				this.#pump();
			});
		}
	}

	#current(attempt: Attempt): boolean {
		return attempt.epoch === this.#epoch && attempt.sameOrganization() && this.#orgId === attempt.orgId;
	}

	async #read(attempt: Attempt): Promise<void> {
		const { request } = attempt.job;
		let applied: boolean;
		try {
			applied = await readIntoStores(
				attempt.orgId,
				request,
				this.#loadRange,
				() =>
					untrack(() =>
						this.#current(attempt)
							? request.collections.filter((collection) => !attempt.superseded.includes(collection))
							: null
					),
				(data, collections) => untrack(() => this.#landed(attempt, data, collections))
			);
		} catch {
			untrack(() => this.#settleFailed(attempt));
			return;
		}
		if (!applied) untrack(() => this.#dropped(attempt));
	}

	#landed(attempt: Attempt, data: CalendarRangeData, applied: readonly CalendarRangeCollection[]): void {
		this.#active = this.#active.filter((other) => other !== attempt);
		const { job } = attempt;
		const eventsRefused = applied.includes('events') && data.projection?.kind === 'failed';
		const answered = applied.filter((collection) => collection !== 'events' || !eventsRefused);
		if (answered.includes('events')) this.#applyProjection(data);
		this.#held = withRead(this.#held, job.request, answered);
		this.#readSinceRefresh = withRead(this.#readSinceRefresh, job.request, answered);
		if (job.kind === 'need' && eventsRefused) {
			this.#failed = [...this.#failed, { ...job.request, collections: ['events'] }];
		}
		for (const intent of this.#intents) {
			if (job.kind === 'reread' && eventsRefused && within(intent.remaining.events, job.request).length > 0) {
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
		} else {
			for (const intent of this.#intents) {
				if (collections.some((collection) => within(intent.remaining[collection], job.request).length > 0)) {
					intent.settle('failed');
				}
			}
		}
		this.#planRereads();
	}

	#dropped(attempt: Attempt): void {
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
		this.#pump();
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
		// A callback kept past teardown, such as a toast's Retry, may still call reread; it must read nothing.
		this.#sameOrganization = () => false;
	}
}
