// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { groupCatalogSnapshots } from './groups.svelte';
import { pinnedGroupsSnapshots } from './pinnedGroups.svelte';
import { personnelRosterSnapshots, personnelStore, rosterStore } from './personnel.svelte';
import type { Personnel } from '../personnel.types';

const mockPersonnel: Personnel[] = [
	{
		id: '1',
		firstName: 'John',
		lastName: 'Doe',
		rank: 'SGT',
		groupId: 'g1',
		groupName: 'Alpha',
		mos: '11B',
		clinicRole: 'Medic'
	},
	{
		id: '2',
		firstName: 'Jane',
		lastName: 'Smith',
		rank: 'PFC',
		groupId: 'g1',
		groupName: 'Alpha',
		mos: '68W',
		clinicRole: 'Provider'
	},
	{
		id: '3',
		firstName: 'Bob',
		lastName: 'Alpha',
		rank: 'SGT',
		groupId: 'g2',
		groupName: 'Bravo',
		mos: '11B',
		clinicRole: 'Medic'
	}
];

describe('personnelStore', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		personnelStore.load(structuredClone(mockPersonnel), 'org-1');
		groupCatalogSnapshots.load([], 'org-1');
		pinnedGroupsSnapshots.load([], 'org-1');
	});

	it('ignores Groups and pins loaded for another Organization', () => {
		groupCatalogSnapshots.load([{ id: 'g2', name: 'Bravo', sortOrder: 0, parentId: null, depth: 1 as const }], 'org-2');
		pinnedGroupsSnapshots.load(['g2'], 'org-2');

		expect(
			rosterStore
				.readModel()
				.full()
				.personnelByGroup.map((group) => group.group)
		).toEqual(['Alpha', 'Bravo']);
	});

	it('replaces the public roster when hydration switches Organizations', () => {
		expect(
			rosterStore
				.readModel()
				.full({ status: 'active' })
				.personnel.map((person) => person.id)
				.sort()
		).toEqual(['1', '2', '3']);

		personnelRosterSnapshots.load([{ ...mockPersonnel[0], id: 'other-org-person' }], 'org-2');

		expect(rosterStore.orgId).toBe('org-2');
		expect(
			rosterStore
				.readModel()
				.full({ status: 'active' })
				.personnel.map((person) => person.id)
		).toEqual(['other-org-person']);
		expect(rosterStore.items.some((person) => person.id === '1')).toBe(false);
	});
});
