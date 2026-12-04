import {
	CONFIRMED_CHANGE_RETENTION_MS,
	nextConfirmedSequence,
	SnapshotTooOldError,
	organizationLifetime,
	stillInOrganizationLifetime,
	type SnapshotRead,
	type SnapshotTarget
} from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';

function removeOne(values: number[], value: number) {
	const index = values.indexOf(value);
	return index === -1 ? values : [...values.slice(0, index), ...values.slice(index + 1)];
}

const PIN_FAILURE_MESSAGE = 'Failed to update pinned Groups. Try again.';

export class PinnedGroupsStore {
	#pinnedGroups = $state.raw<string[]>([]);
	#orgId = $state('');
	#pendingMutations = 0;
	#version = 0;
	#rereadAfterSettle = false;
	#organizationVersion = 0;
	#loadedLifetime = organizationLifetime();
	#loadVersion = 0;
	#confirmed: { sequence: number; confirmedAt: number; groupId: string; pinned: boolean }[] = [];
	#openReadsSince: number[] = [];
	#prunedThrough = 0;

	get list() {
		return this.#pinnedGroups;
	}

	get loadVersion() {
		return this.#loadVersion;
	}

	get orgId() {
		return this.#orgId;
	}

	load(pinnedGroups: string[], orgId: string, since?: number) {
		if (orgId !== this.#orgId || this.#loadedLifetime !== organizationLifetime()) {
			this.#organizationVersion++;
			this.#pendingMutations = 0;
			this.#rereadAfterSettle = false;
			this.#confirmed = [];
			this.#prunedThrough = 0;
			this.#loadedLifetime = organizationLifetime();
		} else if (this.#pendingMutations > 0) return;
		else if (since !== undefined && since < this.#prunedThrough) throw new SnapshotTooOldError();
		this.#version++;
		this.#loadVersion++;
		this.#pinnedGroups = pinnedGroups;
		if (since !== undefined) {
			for (const change of this.#confirmed) {
				if (change.sequence <= since) continue;
				const without = this.#pinnedGroups.filter((id) => id !== change.groupId);
				if (!change.pinned) this.#pinnedGroups = without;
				else if (without.length === this.#pinnedGroups.length) this.#pinnedGroups = [...without, change.groupId];
			}
		}
		this.#orgId = orgId;
	}

	beginRead(since: number): SnapshotRead<string[]> {
		this.#openReadsSince = [...this.#openReadsSince, since];
		let open = true;
		return {
			apply: (groupIds, orgId) => this.load(groupIds, orgId, since),
			close: () => {
				if (!open) return;
				open = false;
				this.#openReadsSince = removeOne(this.#openReadsSince, since);
			}
		};
	}

	#confirm(groupId: string, pinned: boolean) {
		const confirmedAt = Date.now();
		const needed = Math.min(...this.#openReadsSince);
		const kept = this.#confirmed.filter(
			(change) => change.confirmedAt > confirmedAt - CONFIRMED_CHANGE_RETENTION_MS || change.sequence > needed
		);
		for (const change of this.#confirmed) {
			if (!kept.includes(change)) this.#prunedThrough = Math.max(this.#prunedThrough, change.sequence);
		}
		this.#confirmed = [...kept, { sequence: nextConfirmedSequence(), confirmedAt, groupId, pinned }];
	}

	forgetGroup(groupId: string) {
		this.#version++;
		this.#confirm(groupId, false);
		if (!this.#pinnedGroups.includes(groupId)) return;
		this.#pinnedGroups = this.#pinnedGroups.filter((id) => id !== groupId);
	}

	isPinned(groupId: string): boolean {
		return this.#pinnedGroups.includes(groupId);
	}

	#mutationScope(): () => boolean {
		const version = this.#organizationVersion;
		const sameLifetime = stillInOrganizationLifetime();
		return () => sameLifetime() && version === this.#organizationVersion;
	}

	async #settle(orgId: string, current: () => boolean) {
		if (!current()) return;
		this.#pendingMutations--;
		if (this.#pendingMutations > 0 || !this.#rereadAfterSettle) return;
		this.#rereadAfterSettle = false;
		for (let attempt = 0; attempt < 3; attempt++) {
			const version = this.#version;
			let saved: unknown;
			try {
				const res = await fetch(`/org/${orgId}/api/pinned-groups`);
				saved = res.ok ? await res.json() : null;
			} catch {
				return;
			}
			if (!current() || !Array.isArray(saved) || !saved.every((id) => typeof id === 'string')) return;
			if (this.#pendingMutations > 0) {
				this.#rereadAfterSettle = true;
				return;
			}
			if (this.#version === version) {
				this.#pinnedGroups = saved;
				return;
			}
		}
	}

	async pin(groupId: string): Promise<boolean> {
		if (this.#pinnedGroups.includes(groupId)) return true;

		const current = this.#mutationScope();
		const orgId = this.#orgId;
		this.#pendingMutations++;
		this.#version++;
		this.#pinnedGroups = [...this.#pinnedGroups, groupId];

		try {
			const res = await fetch(`/org/${orgId}/api/pinned-groups`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ groupId, sortOrder: this.#pinnedGroups.length - 1 })
			});
			if (!res.ok) throw new Error('Failed to pin group');
			if (!current()) return false;
			this.#confirm(groupId, true);
			return true;
		} catch {
			if (current()) {
				this.#pinnedGroups = this.#pinnedGroups.filter((id) => id !== groupId);
				toastStore.error(PIN_FAILURE_MESSAGE);
				this.#rereadAfterSettle = true;
			}
			return false;
		} finally {
			void this.#settle(orgId, current);
		}
	}

	async unpin(groupId: string): Promise<boolean> {
		const current = this.#mutationScope();
		const orgId = this.#orgId;
		this.#pendingMutations++;
		this.#version++;
		const originalIndex = this.#pinnedGroups.indexOf(groupId);
		this.#pinnedGroups = this.#pinnedGroups.filter((id) => id !== groupId);

		try {
			const res = await fetch(`/org/${orgId}/api/pinned-groups`, {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ groupId })
			});
			if (!res.ok) throw new Error('Failed to unpin group');
			if (!current()) return false;
			this.#confirm(groupId, false);
			return true;
		} catch {
			if (current() && originalIndex >= 0 && !this.#pinnedGroups.includes(groupId)) {
				const restored = [...this.#pinnedGroups];
				restored.splice(Math.min(originalIndex, restored.length), 0, groupId);
				this.#pinnedGroups = restored;
			}
			if (current()) {
				toastStore.error(PIN_FAILURE_MESSAGE);
				this.#rereadAfterSettle = true;
			}
			return false;
		} finally {
			void this.#settle(orgId, current);
		}
	}

	async toggle(groupId: string): Promise<boolean> {
		if (this.isPinned(groupId)) {
			return this.unpin(groupId);
		} else {
			return this.pin(groupId);
		}
	}
}

const pinnedGroupManagementStore = new PinnedGroupsStore();

export const pinnedGroupsStore = {
	get list() {
		return pinnedGroupManagementStore.list;
	},
	get orgId() {
		return pinnedGroupManagementStore.orgId;
	},
	toggle(groupId: string) {
		return pinnedGroupManagementStore.toggle(groupId);
	}
};

export function forgetGroupPin(groupId: string) {
	pinnedGroupManagementStore.forgetGroup(groupId);
}

export const pinnedGroupsSnapshots = {
	get loadVersion() {
		return pinnedGroupManagementStore.loadVersion;
	},
	get orgId() {
		return pinnedGroupManagementStore.orgId;
	},
	load(groupIds: string[], orgId: string) {
		pinnedGroupManagementStore.load(groupIds, orgId);
	},
	unload() {
		pinnedGroupManagementStore.load([], '');
	},
	beginSnapshot(since?: number): SnapshotRead<string[]> {
		return since === undefined
			? { apply: (groupIds, orgId) => pinnedGroupManagementStore.load(groupIds, orgId), close() {} }
			: pinnedGroupManagementStore.beginRead(since);
	}
} satisfies SnapshotTarget<string[]> & { load(groupIds: string[], orgId: string): void };
