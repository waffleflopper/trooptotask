import { describe, expect, it } from 'vitest';
import { testCollectionSnapshots, testValueSnapshots } from '$lib/test-support/snapshotStores';
import type { Group } from '$features/personnel/contracts';
import type { Personnel } from './personnel.types';
import type { PersonnelCalendarStatusSnapshot } from '$features/personnel/contracts';
import { createPersonnelWorkspaceHydrator, type PersonnelHydrationStores } from './personnelWorkspaceHydration.svelte';
import type { PersonnelWorkspaceHydration } from './contracts';

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function createStores() {
	return {
		personnelStore: testCollectionSnapshots<Personnel>(),
		groupsStore: testCollectionSnapshots<Group>(),
		statusTypesStore: testCollectionSnapshots<PersonnelCalendarStatusSnapshot>(),
		pinnedGroupsStore: testValueSnapshots<string[]>([])
	} satisfies PersonnelHydrationStores;
}

describe('Personnel workspace hydration adapter', () => {
	it('hydrates explicit Personnel workspace targets through the adapter interface', async () => {
		const stores = createStores();
		const person = { id: 'p1', firstName: 'John', lastName: 'Smith' } as Personnel;
		const group = { id: 'g1', name: 'Alpha', sortOrder: 0 } as Group;
		const statusType = { id: 'st1', name: 'Leave' } as PersonnelCalendarStatusSnapshot;
		const deferredPersonnel = deferred<Personnel[]>();
		const hydration: PersonnelWorkspaceHydration = {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel:1', items: deferredPersonnel.promise },
			groups: { snapshotKey: 'groups:1', items: [group] },
			statusTypes: { snapshotKey: 'status:1', items: [statusType] },
			pinnedGroups: { snapshotKey: 'pinned:1', items: ['Alpha'] }
		};

		const pending = createPersonnelWorkspaceHydrator().hydrate(hydration, stores);

		expect(stores.personnelStore.loading).toBe(true);
		expect(stores.groupsStore.items).toEqual([group]);
		expect(stores.pinnedGroupsStore.items).toEqual(['Alpha']);

		deferredPersonnel.resolve([person]);
		await pending;

		expect(stores.personnelStore.items).toEqual([person]);
		expect(stores.statusTypesStore.items).toEqual([statusType]);
		expect(stores.personnelStore.orgId).toBe('org-1');
		expect(stores.personnelStore.loading).toBe(false);
	});
});
