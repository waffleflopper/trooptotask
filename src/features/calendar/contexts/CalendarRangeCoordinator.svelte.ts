import type { CalendarBootstrap, CalendarRangeData } from '$features/calendar/calendar.types';
import { untrack } from 'svelte';
import { stillInOrganizationLifetime } from '$lib/stores/core';
import {
	CALENDAR_RANGE_COLLECTIONS,
	extendLoadedRange,
	getCalendarRangeGaps,
	planCalendarRangeReads,
	type CalendarCoverage,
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

type CalendarBootstrapRangeData = Pick<CalendarBootstrap, 'rangeStart' | 'rangeEnd' | 'availabilityRange'>;

interface CalendarRangeCoordinatorDeps {
	loadRange?: typeof loadCalendarRange;
	mergeRangeIntoStores?: typeof mergeCalendarRangeIntoStores;
}

export type CalendarRangeStatus = 'ready' | 'loading' | 'error';

/** The matrix does not wait for Events, so their gaps are not part of the range status. */
function withoutEvents({ events: _events, ...coverage }: CalendarCoverage): CalendarCoverage {
	return coverage;
}

function bootstrapCoverage(bootstrap: CalendarBootstrapRangeData): CalendarCoverage {
	return {
		availability: bootstrap.availabilityRange,
		assignments: { rangeStart: bootstrap.rangeStart, rangeEnd: bootstrap.rangeEnd }
	};
}

function extendCoverage(coverage: CalendarCoverage, read: CalendarCoverage): CalendarCoverage {
	const extended = { ...coverage };
	for (const collection of CALENDAR_RANGE_COLLECTIONS) {
		const range = read[collection];
		if (range) extended[collection] = extendLoadedRange(extended[collection] ?? null, range);
	}
	return extended;
}

const MAX_READS_IN_FLIGHT = 2;

export class CalendarRangeCoordinator {
	/** The days whose rows the stores hold. A refresh keeps them on screen. */
	loaded = $state<CalendarCoverage>({});
	loading = $state(false);
	error = $state<Error | null>(null);
	retryToken = $state(0);
	/** Events, suspenses and commitments of the ranges read so far; every read adds to it. */
	projection = $state.raw<CalendarProjection>(EMPTY_PROJECTION);
	taskingFacts = $state.raw<CalendarTaskingFacts>(EMPTY_TASKING_FACTS);
	/** The last read answered everything but the projection, which the server could not read. */
	projectionFailed = $state(false);

	/** The days read since the workspace last refreshed; reads fill the shown days missing from it. */
	#current = $state<CalendarCoverage>({});
	#pendingRangeKey = $state<string | null>(null);
	#failedRangeKey = $state<string | null>(null);
	#requestSerial = 0;
	// Rereads after Tasking writes overlap without starting a range read, so they keep their own order.
	#eventsSerial = 0;
	readonly #loadRange: typeof loadCalendarRange;
	readonly #mergeRangeIntoStores: typeof mergeCalendarRangeIntoStores;

	constructor(deps: CalendarRangeCoordinatorDeps = {}) {
		this.#loadRange = deps.loadRange ?? loadCalendarRange;
		this.#mergeRangeIntoStores = deps.mergeRangeIntoStores ?? mergeCalendarRangeIntoStores;
	}

	reset(): void {
		this.loaded = {};
		this.#current = {};
		this.projection = EMPTY_PROJECTION;
		this.taskingFacts = EMPTY_TASKING_FACTS;
		this.projectionFailed = false;
		this.#pendingRangeKey = null;
		this.#failedRangeKey = null;
		this.loading = false;
		this.error = null;
		this.cancelInFlightLoads();
	}

	cancelInFlightLoads(): void {
		this.#requestSerial += 1;
		this.#pendingRangeKey = null;
		this.loading = false;
	}

	includeBootstrap(bootstrap: CalendarBootstrapRangeData): void {
		this.#include(bootstrapCoverage(bootstrap));
	}

	/**
	 * A refreshed workspace of the same Organization is current only for the dates it carries. Every other held day
	 * stays on screen and is read again when a view needs it.
	 */
	revalidate(bootstrap: CalendarBootstrapRangeData): void {
		const carried = bootstrapCoverage(bootstrap);
		const held = { ...untrack(() => this.loaded) };
		for (const collection of CALENDAR_RANGE_COLLECTIONS) {
			const range = carried[collection];
			const kept = held[collection];
			if (!range) continue;
			const merged = extendLoadedRange(kept ?? null, range);
			// A disjoint workspace range would replace the held days the view still shows.
			if (!kept || (merged.rangeStart <= kept.rangeStart && merged.rangeEnd >= kept.rangeEnd))
				held[collection] = merged;
		}
		this.loaded = held;
		this.#current = carried;
		this.error = null;
		this.projectionFailed = false;
		this.#failedRangeKey = null;
		this.cancelInFlightLoads();
	}

	applyToBootstrap<TBootstrap extends CalendarBootstrapRangeData>(bootstrap: TBootstrap): TBootstrap {
		const { availability, assignments } = this.loaded;
		return {
			...bootstrap,
			rangeStart: assignments?.rangeStart ?? bootstrap.rangeStart,
			rangeEnd: assignments?.rangeEnd ?? bootstrap.rangeEnd,
			availabilityRange: availability ?? bootstrap.availabilityRange
		};
	}

	retryFailedRange(): void {
		this.error = null;
		this.projectionFailed = false;
		this.#failedRangeKey = null;
		this.retryToken += 1;
	}

	status(needed: CalendarCoverage): CalendarRangeStatus {
		if (this.#shows(withoutEvents(needed))) return 'ready';
		return this.error ? 'error' : 'loading';
	}

	/**
	 * The matrix or the Events region keeps rows read before the workspace refreshed, but reading them again failed.
	 * Each region is checked alone, since either may show while the other has never been read.
	 */
	refreshFailed(needed: CalendarCoverage): boolean {
		if (this.error === null && !this.projectionFailed) return false;
		const regions = [withoutEvents(needed), needed.events ? { events: needed.events } : {}];
		return regions.some((region) => planCalendarRangeReads(this.#current, region).length > 0 && this.#shows(region));
	}

	/** The Events region alone: a failed projection read leaves `status` ready and the matrix usable. */
	projectionStatus(needed: CalendarCoverage): CalendarRangeStatus {
		if (!needed.events || this.#shows({ events: needed.events })) return 'ready';
		return this.error || this.projectionFailed ? 'error' : 'loading';
	}

	/** Whether the stores hold rows for every day of `needed`, read since the refresh or kept from before it. */
	#shows(needed: CalendarCoverage): boolean {
		return CALENDAR_RANGE_COLLECTIONS.every((collection) => {
			const range = needed[collection];
			if (!range) return true;
			const held = this.loaded[collection] ?? null;
			return getCalendarRangeGaps(this.#current[collection] ?? null, range).every(
				(gap) => getCalendarRangeGaps(held, gap).length === 0
			);
		});
	}

	/** Reads whatever part of `needed` is not loaded yet. Callers check view capability first. */
	async ensureRange(orgId: string, needed: CalendarCoverage): Promise<void> {
		const nextRanges = planCalendarRangeReads(
			untrack(() => this.#current),
			needed
		);

		if (nextRanges.length === 0) {
			// A late disjoint reply would replace coverage this range relies on.
			this.cancelInFlightLoads();
			this.#failedRangeKey = null;
			this.error = null;
			return;
		}

		const requestKey = nextRanges
			.map((read) => `${read.rangeStart}:${read.rangeEnd}:${read.collections.join(',')}`)
			.join('|');
		const pendingRangeKey = untrack(() => this.#pendingRangeKey);
		const failedRangeKey = untrack(() => this.#failedRangeKey);
		if (pendingRangeKey === requestKey || failedRangeKey === requestKey) {
			return;
		}

		this.loading = true;
		this.error = null;
		if (nextRanges.some((read) => read.collections.includes('events'))) this.projectionFailed = false;
		this.#pendingRangeKey = requestKey;
		const requestSerial = ++this.#requestSerial;
		const read = beginCalendarRangeRead();

		try {
			const rangeDataSets = await this.#readRanges(orgId, nextRanges, requestSerial);
			if (requestSerial !== this.#requestSerial) {
				return;
			}

			for (const rangeData of rangeDataSets) this.#mergeRangeIntoStores(orgId, rangeData, read);
			const projections = rangeDataSets.flatMap((rangeData) => rangeData.projection ?? []);
			this.projectionFailed = projections.some((read) => read.kind === 'failed');
			if (!this.projectionFailed) this.#applyProjections(rangeDataSets);
			this.#include(this.projectionFailed ? withoutEvents(needed) : needed);
			this.loading = false;
			// A refused projection waits for a Retry rather than reading again on every pass.
			this.#failedRangeKey = this.projectionFailed ? requestKey : null;
			this.#pendingRangeKey = null;
		} catch (error) {
			if (requestSerial !== this.#requestSerial) {
				return;
			}

			this.error = error instanceof Error ? error : new Error('Failed to load calendar range');
			this.loading = false;
			this.#failedRangeKey = requestKey;
			this.#pendingRangeKey = null;
		} finally {
			read.close();
		}
	}

	/**
	 * Reads the assignments of `needed` again, loaded or not, after a write the server refused because another
	 * operator changed them. Coverage and the shown status stay as they are. Nothing is applied when the user has
	 * left the Organization or the page has left the range meanwhile; a failed read leaves the stores as they were.
	 */
	async rereadAssignments(orgId: string, needed: CalendarCoverage): Promise<'read' | 'failed' | 'abandoned'> {
		if (!needed.assignments) return 'read';
		const requestSerial = this.#requestSerial;
		const sameOrganization = stillInOrganizationLifetime();
		const read = beginCalendarRangeRead();
		try {
			const reads = planCalendarRangeReads({}, { assignments: needed.assignments });
			const rangeDataSets = await this.#readRanges(orgId, reads, requestSerial);
			if (!sameOrganization() || requestSerial !== this.#requestSerial) return 'abandoned';
			for (const rangeData of rangeDataSets) this.#mergeRangeIntoStores(orgId, rangeData, read);
			return 'read';
		} catch {
			return sameOrganization() && requestSerial === this.#requestSerial ? 'failed' : 'abandoned';
		} finally {
			read.close();
		}
	}

	/**
	 * Reads the loaded Events range again after a Tasking write, so markers, cards and the badge show the result.
	 * Nothing is applied when the user has left the Organization or another read has started meanwhile.
	 */
	async rereadEvents(orgId: string): Promise<'read' | 'failed' | 'abandoned'> {
		const events = untrack(() => this.loaded.events);
		if (!events) return 'read';
		const requestSerial = this.#requestSerial;
		const eventsSerial = ++this.#eventsSerial;
		const sameOrganization = stillInOrganizationLifetime();
		const current = () =>
			sameOrganization() && requestSerial === this.#requestSerial && eventsSerial === this.#eventsSerial;
		try {
			const rangeDataSets = await this.#readRanges(orgId, planCalendarRangeReads({}, { events }), requestSerial);
			if (!current()) return 'abandoned';
			if (rangeDataSets.some((rangeData) => rangeData.projection?.kind !== 'loaded')) return 'failed';
			this.#applyProjections(rangeDataSets);
			return 'read';
		} catch {
			return current() ? 'failed' : 'abandoned';
		}
	}

	#applyProjections(rangeDataSets: CalendarRangeData[]): void {
		for (const rangeData of rangeDataSets) {
			if (rangeData.projection?.kind !== 'loaded') continue;
			this.projection = replaceProjectionRange(this.projection, rangeData, rangeData.projection);
			this.taskingFacts = mergeTaskingFacts(this.taskingFacts, rangeData.projection.facts);
		}
	}

	#include(read: CalendarCoverage): void {
		this.loaded = extendCoverage(
			untrack(() => this.loaded),
			read
		);
		this.#current = extendCoverage(
			untrack(() => this.#current),
			read
		);
	}

	async #readRanges(
		orgId: string,
		ranges: CalendarRangeRequest[],
		requestSerial: number
	): Promise<CalendarRangeData[]> {
		const results: CalendarRangeData[] = [];
		let next = 0;
		let failed = false;
		const readNext = async (): Promise<void> => {
			while (!failed && next < ranges.length && requestSerial === this.#requestSerial) {
				const index = next++;
				try {
					results[index] = await this.#loadRange(orgId, ranges[index]);
				} catch (error) {
					failed = true;
					throw error;
				}
			}
		};
		await Promise.all(Array.from({ length: Math.min(MAX_READS_IN_FLIGHT, ranges.length) }, readNext));
		return results;
	}
}
