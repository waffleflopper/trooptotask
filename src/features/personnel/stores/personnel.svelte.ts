import { groupsStore } from './groups.svelte';
import { pinnedGroupsStore } from './pinnedGroups.svelte';
import { createRosterReadModel, type CreateRosterReadModelInput, type RosterReadModel } from '../rosterReadModel';
import { collectionSnapshots, defineStore } from '$lib/stores/core';
import type { Store } from '$lib/stores/core';
import type { Personnel } from '../personnel.types';

export type RosterReadModelStoreOptions = Pick<CreateRosterReadModelInput, 'fallbackGroupName'>;

export interface RosterStoreExtensions extends Record<string, unknown> {
	addBatchResults: (inserted: Personnel[]) => void;
	removeLocal: (id: string) => void;
	updateLocalWhere: (predicate: (item: Personnel) => boolean, updater: (item: Personnel) => Personnel) => void;
	readModel: (options?: RosterReadModelStoreOptions) => RosterReadModel;
}

export type RosterWriteStore = Store<Personnel> & RosterStoreExtensions;

export type RosterReadStore = Pick<RosterWriteStore, 'items' | 'orgId' | 'readModel'>;

function enhance(base: Store<Personnel>): RosterStoreExtensions {
	return {
		addBatchResults(inserted: Personnel[]) {
			base.appendLocal(inserted);
		},

		removeLocal(id: string) {
			base.removeLocalWhere((p) => p.id === id);
		},

		updateLocalWhere: base.updateLocalWhere,

		readModel(options = {}) {
			const inOrganization = (storeOrgId: string) => storeOrgId === base.orgId;
			return createRosterReadModel({
				personnel: base.rawItems,
				groups: inOrganization(groupsStore.orgId) ? groupsStore.items : [],
				pinnedGroupIds: inOrganization(pinnedGroupsStore.orgId) ? pinnedGroupsStore.list : [],
				...options
			});
		}
	};
}

export const personnelStore: RosterWriteStore = defineStore<Personnel, RosterStoreExtensions>(
	{ table: 'personnel' },
	enhance
);

export const rosterStore: RosterReadStore = {
	get items() {
		return personnelStore.items;
	},
	get orgId() {
		return personnelStore.orgId;
	},
	readModel(options) {
		return personnelStore.readModel(options);
	}
};

export const personnelRosterSnapshots = collectionSnapshots(personnelStore);

export async function createPersonnel(data: Omit<Personnel, 'id'>): Promise<Personnel | null> {
	return personnelStore.add(data);
}
