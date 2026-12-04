import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import {
	plannerRostersSchema,
	rosterDayReplySchema,
	rosterFillPreviewSchema,
	rosterReplacementSchema,
	rosterSwapOptionsSchema,
	type RosterDay,
	type RosterFillPreview,
	type RosterReplacement,
	type RosterSwapOptions
} from '$features/calendar/contracts';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { dailyAssignmentsStore } from '$features/calendar/stores/dailyAssignments.svelte';
import { decodePlannerRosters, type RosterView } from '$features/calendar/utils/plannerRosters';
import { buildRequestError, settleOnlyWithinOrganizationLifetime } from '$lib/stores/core';

export type PlannerRosterStatus = 'idle' | 'loading' | 'ready' | 'error';

export type RosterDayRead =
	| { readonly status: 'loading' }
	| { readonly status: 'ready'; readonly day: RosterDay | null; readonly stale?: true }
	| { readonly status: 'error' };

type MonthRequest = { readonly orgId: string; readonly month: string; readonly today: string };
type DayRequest = { readonly orgId: string; readonly typeId: string; readonly date: string; readonly today: string };

const dayKey = (request: DayRequest) => `${request.typeId}|${request.date}`;

export class PlannerRosterRead {
	status = $state<PlannerRosterStatus>('idle');
	rosters = $state.raw<ReadonlyMap<string, RosterView>>(new Map());
	stale = $state(false);

	#request: MonthRequest | null = null;
	#serial = 0;
	#days = new SvelteMap<string, RosterDayRead>();
	#dayOrg = $state<string | null>(null);
	#generation = $state(0);
	#dayGeneration = new Map<string, number>();

	constructor() {
		let seen = rosterInputWrites();
		$effect(() => {
			const writes = rosterInputWrites();
			if (writes === seen) return;
			seen = writes;
			untrack(() => this.#invalidate());
		});
	}

	load(request: MonthRequest): void {
		untrack(() => {
			const current = this.#request;
			if (current?.orgId === request.orgId && current.month === request.month && current.today === request.today)
				return;
			const sameMonth = current?.orgId === request.orgId && current.month === request.month;
			this.#request = request;
			if (!sameMonth || this.status === 'error') {
				this.rosters = new Map();
				this.status = 'loading';
				this.stale = false;
			}
			void this.#read(request);
		});
	}

	refresh(): void {
		if (this.#request) void this.#read(this.#request);
	}

	retry(): void {
		if (!this.#request) return;
		if (this.status === 'error') this.status = 'loading';
		void this.#read(this.#request);
	}

	reset(): void {
		untrack(() => {
			this.#serial += 1;
			this.#request = null;
			this.rosters = new Map();
			this.status = 'idle';
			this.stale = false;
		});
	}

	day(request: DayRequest): RosterDayRead | undefined {
		return request.orgId === this.#dayOrg ? this.#days.get(dayKey(request)) : undefined;
	}

	loadDay(request: DayRequest): void {
		void this.#generation;
		untrack(() => {
			if (request.orgId !== this.#dayOrg) this.#dropDays(request.orgId);
			const key = dayKey(request);
			if (this.#dayGeneration.get(key) === this.#generation) return;
			void this.#readDay(request);
		});
	}

	retryDay(request: DayRequest): void {
		if (request.orgId === this.#dayOrg) void this.#readDay(request);
	}

	#invalidate(): void {
		if (this.status === 'ready' || this.status === 'loading') this.refresh();
		this.#generation += 1;
	}

	#dropDays(orgId: string): void {
		this.#dayOrg = orgId;
		this.#generation += 1;
		this.#days.clear();
		this.#dayGeneration.clear();
	}

	async #read(request: MonthRequest): Promise<void> {
		const serial = ++this.#serial;
		const owns = () => serial === this.#serial;
		const resource = `/org/${request.orgId}/api/duty-rosters?today=${request.today}&month=${request.month}`;
		try {
			const res = await settleOnlyWithinOrganizationLifetime(fetch(resource), owns);
			if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'GET', resource), owns);
			const rosters = plannerRostersSchema.parse(await settleOnlyWithinOrganizationLifetime(res.json(), owns));
			this.rosters = decodePlannerRosters(rosters);
			this.status = 'ready';
			this.stale = false;
		} catch {
			if (!owns()) return;
			if (this.status === 'ready') this.stale = true;
			else this.status = 'error';
		}
	}

	async #readDay(request: DayRequest): Promise<void> {
		const key = dayKey(request);
		const generation = this.#generation;
		this.#dayGeneration.set(key, generation);
		const shown = this.#days.get(key);
		if (shown?.status !== 'ready') this.#days.set(key, { status: 'loading' });
		const owns = () => request.orgId === this.#dayOrg && this.#dayGeneration.get(key) === generation;
		const resource = `/org/${request.orgId}/api/duty-rosters/day?typeId=${request.typeId}&date=${request.date}&today=${request.today}`;
		try {
			const res = await settleOnlyWithinOrganizationLifetime(fetch(resource), owns);
			if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'GET', resource), owns);
			const day = rosterDayReplySchema.parse(await settleOnlyWithinOrganizationLifetime(res.json(), owns));
			this.#days.set(key, { status: 'ready', day });
		} catch {
			if (!owns()) return;
			const current = this.#days.get(key);
			this.#days.set(key, current?.status === 'ready' ? { ...current, stale: true } : { status: 'error' });
		}
	}
}

function rosterInputWrites(): number {
	return dailyAssignmentsStore.writes + availabilityStore.writes;
}

export async function previewRosterFill(
	orgId: string,
	input: { typeId: string; today: string; from: string; through: string }
): Promise<RosterFillPreview> {
	const resource = `/org/${orgId}/api/duty-rosters/fill/preview`;
	const res = await settleOnlyWithinOrganizationLifetime(
		fetch(resource, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		})
	);
	if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'POST', resource));
	return rosterFillPreviewSchema.parse(await settleOnlyWithinOrganizationLifetime(res.json()));
}

export async function previewRosterReplacement(
	orgId: string,
	input: { typeId: string; today: string; date: string; assigneeId?: string }
): Promise<RosterReplacement> {
	const resource = `/org/${orgId}/api/duty-rosters/replacement/preview`;
	const res = await settleOnlyWithinOrganizationLifetime(
		fetch(resource, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		})
	);
	if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'POST', resource));
	return rosterReplacementSchema.parse(await settleOnlyWithinOrganizationLifetime(res.json()));
}

export async function previewRosterSwap(
	orgId: string,
	input: { typeId: string; today: string; date: string }
): Promise<RosterSwapOptions> {
	const resource = `/org/${orgId}/api/duty-rosters/swap?typeId=${input.typeId}&today=${input.today}&date=${input.date}`;
	const res = await settleOnlyWithinOrganizationLifetime(fetch(resource));
	if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'GET', resource));
	return rosterSwapOptionsSchema.parse(await settleOnlyWithinOrganizationLifetime(res.json()));
}
