import {
	buildRequestError,
	defineStore,
	stillInOrganizationLifetime,
	settleOnlyWithinOrganizationLifetime
} from '$lib/stores/core';
import type { DeleteResult, Store } from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';
import {
	statusEffectChangesSchema,
	statusTypesSchema,
	type StatusEffectChange,
	type StatusType
} from '$features/calendar/contracts';
import type { RosterEffect } from '$features/calendar/roster/rosterTypes';
import { sameIdList } from '$features/calendar/utils/idList';
import { getCatalogUsage, putCatalogArchive, type CatalogUsage } from '$lib/stores/core/catalogArchive';
import { confirmedNotSaved } from './calendarCommandResponse';

export type StatusTypeDraft = Pick<StatusType, 'name' | 'color' | 'textColor' | 'shortLabel' | 'rosterEffect'>;

export type StatusOrderChange =
	| { status: 'saved' | 'stale' | 'busy' }
	| { status: 'not-saved'; message: string; showsSaved: boolean }
	| { status: 'unconfirmed'; showsSaved: boolean };

type OrderFlight = {
	readonly orgId: string;
	readonly inLifetime: () => boolean;
	readonly done: Promise<StatusOrderChange>;
};

interface StatusTypeExtensions extends Record<string, unknown> {
	readonly active: StatusType[];
	readonly orderBusy: boolean;
	readonly pendingOrder: readonly string[] | null;
	add: (data: StatusTypeDraft) => Promise<StatusType | null>;
	update: (id: string, data: Partial<StatusTypeDraft>) => Promise<boolean>;
	remove: (id: string) => Promise<DeleteResult>;
	setArchived: (id: string, archived: boolean) => Promise<void>;
	loadUsage: () => Promise<CatalogUsage>;
	previewEffect: (id: string, rosterEffect: RosterEffect, today: string) => Promise<StatusEffectChange[]>;
	setOrder: (ids: readonly string[]) => Promise<StatusOrderChange>;
}

async function responseMessage(res: Response): Promise<string> {
	const fallback = 'The status order was not saved.';
	const raw = await res.text().catch(() => '');
	try {
		const parsed = JSON.parse(raw) as { message?: string };
		return parsed.message ?? fallback;
	} catch {
		return raw || fallback;
	}
}

function failureMessage(result: Extract<StatusOrderChange, { status: 'not-saved' | 'unconfirmed' }>): string {
	if (result.status === 'not-saved') {
		return result.showsSaved ? result.message : `${result.message} Reload to see the saved order.`;
	}
	return result.showsSaved
		? "We couldn't confirm the status order change. The list shows the saved order."
		: "We couldn't confirm the status order change. Reload to see the saved order.";
}

function enhance(base: Store<StatusType>): StatusTypeExtensions {
	let flight = $state.raw<OrderFlight | null>(null);
	let desired = $state.raw<readonly string[]>([]);
	const active = $derived(base.items.filter((type) => !type.archivedAt));

	function currentFlight(): OrderFlight | null {
		return flight && flight.inLifetime() && flight.orgId === base.orgId ? flight : null;
	}

	async function adoptSavedIfUnchanged(orgId: string, owns: () => boolean): Promise<boolean> {
		const loadVersion = base.loadVersion;
		try {
			const res = await settleOnlyWithinOrganizationLifetime(fetch(`/org/${orgId}/api/status-types`));
			if (!res.ok || !owns()) return false;
			const saved = statusTypesSchema.safeParse(await settleOnlyWithinOrganizationLifetime(res.json()));
			if (!saved.success || !owns() || base.loadVersion !== loadVersion) return false;
			base.load(saved.data, orgId);
			return true;
		} catch {
			return false;
		}
	}

	function report(owner: OrderFlight, result: StatusOrderChange): StatusOrderChange {
		if (currentFlight() !== owner) return { status: 'stale' };
		if (result.status === 'not-saved' || result.status === 'unconfirmed') toastStore.error(failureMessage(result));
		return result;
	}

	function applySavedOrder(sent: readonly string[]) {
		const position = new Map(sent.map((id, index) => [id, index]));
		base.updateLocalWhere(
			(type) => position.has(type.id) && type.sortOrder !== position.get(type.id),
			(type) => ({ ...type, sortOrder: position.get(type.id)! })
		);
	}

	async function run(owner: OrderFlight): Promise<StatusOrderChange> {
		const owns = () => currentFlight() === owner;
		let expected: readonly string[] = active.map((type) => type.id);
		try {
			for (;;) {
				const sent = desired;
				const loadVersion = base.loadVersion;
				let res: Response;
				try {
					res = await settleOnlyWithinOrganizationLifetime(
						fetch(`/org/${owner.orgId}/api/status-types/order`, {
							method: 'PUT',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ statusTypeIds: sent, expectedStatusTypeIds: expected })
						})
					);
				} catch {
					return report(owner, { status: 'unconfirmed', showsSaved: await adoptSavedIfUnchanged(owner.orgId, owns) });
				}
				if (!owns()) return { status: 'stale' };
				if (res.ok && base.loadVersion === loadVersion) {
					applySavedOrder(sent);
				} else if (res.ok) {
					const showsSaved = await adoptSavedIfUnchanged(owner.orgId, owns);
					if (
						!showsSaved ||
						!sameIdList(
							active.map((type) => type.id),
							sent
						)
					) {
						return report(owner, { status: 'unconfirmed', showsSaved });
					}
				} else {
					const message = confirmedNotSaved(res)
						? await settleOnlyWithinOrganizationLifetime(responseMessage(res))
						: null;
					const showsSaved = await adoptSavedIfUnchanged(owner.orgId, owns);
					return report(
						owner,
						message === null ? { status: 'unconfirmed', showsSaved } : { status: 'not-saved', message, showsSaved }
					);
				}
				if (sameIdList(desired, sent)) return report(owner, { status: 'saved' });
				expected = sent;
			}
		} finally {
			if (flight === owner) flight = null;
		}
	}

	return {
		get active() {
			return active;
		},

		get orderBusy() {
			return currentFlight() !== null;
		},

		get pendingOrder() {
			return currentFlight() ? desired : null;
		},

		async add(data: StatusTypeDraft) {
			if (currentFlight()) return null;
			return base.add(data as Omit<StatusType, 'id'>);
		},

		async update(id: string, data: Partial<StatusTypeDraft>) {
			if (currentFlight()) return false;
			return base.update(id, data);
		},

		async previewEffect(id: string, rosterEffect: RosterEffect, today: string) {
			const resource = `/org/${base.orgId}/api/status-types/preview`;
			const res = await settleOnlyWithinOrganizationLifetime(
				fetch(resource, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ id, rosterEffect, today })
				})
			);
			if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'POST', resource));
			return statusEffectChangesSchema.parse(await settleOnlyWithinOrganizationLifetime(res.json()));
		},

		async remove(id: string): Promise<DeleteResult> {
			if (currentFlight()) return 'not-saved';
			return base.remove(id);
		},

		async setArchived(id: string, archived: boolean) {
			if (currentFlight()) throw new Error('Wait for the status order to finish saving.');
			const archivedAt = await putCatalogArchive(base.orgId, 'status-types', id, archived);
			base.updateLocalWhere(
				(type) => type.id === id,
				(type) => ({ ...type, archivedAt })
			);
		},

		loadUsage: () => getCatalogUsage(base.orgId, 'status-types'),

		setOrder(ids: readonly string[]): Promise<StatusOrderChange> {
			if (base.busy) return Promise.resolve({ status: 'busy' });
			const current = currentFlight();
			desired = [...ids];
			if (current) return current.done;
			const done = Promise.withResolvers<StatusOrderChange>();
			const owner: OrderFlight = { orgId: base.orgId, inLifetime: stillInOrganizationLifetime(), done: done.promise };
			flight = owner;
			done.resolve(run(owner));
			return owner.done;
		}
	};
}

export const statusTypesStore = defineStore<StatusType, StatusTypeExtensions>(
	{ table: 'status_types', orderBy: [{ field: 'sortOrder' }, { field: 'id' }] },
	enhance
);
