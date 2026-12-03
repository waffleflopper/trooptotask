import { describe, expect, it } from 'vitest';
import type { Group } from '$features/personnel/contracts';
import type { Personnel } from '$features/personnel/contracts';
import type {
	AssignmentType,
	AvailabilityEntry,
	SpecialDay,
	StatusType,
	DailyAssignment
} from '$features/calendar/contracts';
import { collectionSnapshots, createMockAdapter, createStore, storeSnapshotRead } from '$lib/stores/core';
import { testCollectionSnapshots, testValueSnapshots } from '$lib/test-support/snapshotStores';
import { rangeCoversDate, rangeCoversSpan } from './utils/calendarRange';
import { createCalendarWorkspaceHydrator, type CalendarHydrationStores } from './calendarWorkspaceHydration.svelte';
import type { CalendarAssignmentsHydrationItems, CalendarWorkspaceHydration } from './calendar.types';

function createCalendarAssignmentsSnapshots() {
	const rows = testCollectionSnapshots<DailyAssignment>();
	let types: AssignmentType[] = [];
	const load = (nextTypes: AssignmentType[], assignments: DailyAssignment[], orgId: string) => {
		types = nextTypes;
		rows.load(assignments, orgId);
	};
	return {
		get orgId() {
			return rows.orgId;
		},
		get loadVersion() {
			return rows.loadVersion;
		},
		get types() {
			return types;
		},
		get assignments() {
			return rows.items;
		},
		get loadCount() {
			return rows.loadCount;
		},
		load,
		startLoading: rows.startLoading,
		beginSnapshot: (since?: number) =>
			storeSnapshotRead<DailyAssignment, CalendarAssignmentsHydrationItems>(
				rows.store,
				since,
				(assignments, value, orgId) => load(value.types, assignments, orgId),
				(value) => value.assignments,
				rangeCoversDate
			)
	};
}

function createStores() {
	return {
		personnelStore: testCollectionSnapshots<Personnel>(),
		groupsStore: testCollectionSnapshots<Group>(),
		statusTypesStore: testCollectionSnapshots<StatusType>(),
		availabilityEntriesStore: testCollectionSnapshots<AvailabilityEntry>({ coversRange: rangeCoversSpan }),
		specialDaysStore: testCollectionSnapshots<SpecialDay>({ coversRange: rangeCoversDate }),
		calendarAssignmentsStore: createCalendarAssignmentsSnapshots(),
		pinnedGroupsStore: testValueSnapshots<string[]>([])
	} satisfies CalendarHydrationStores;
}

const MAY = { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' };

function hydrationWith(overrides: Partial<CalendarWorkspaceHydration> = {}): CalendarWorkspaceHydration {
	return {
		orgId: 'org-1',
		confirmedChangesByTab: {},
		personnel: { snapshotKey: 'personnel:empty', items: [] },
		groups: { snapshotKey: 'groups:empty', items: [] },
		statusTypes: { snapshotKey: 'status-types:empty', items: [] },
		availabilityEntries: { snapshotKey: 'availability:empty', items: [], range: MAY },
		specialDays: { snapshotKey: 'special-days:empty', items: [], range: MAY },
		calendarAssignments: {
			snapshotKey: 'assignments:empty',
			items: { types: [], assignments: [] },
			range: MAY
		},
		pinnedGroups: { snapshotKey: 'pinned:empty', items: [] },
		...overrides
	};
}

describe('Calendar workspace hydration adapter', () => {
	it('replaces range targets within their range and keeps rows outside it', async () => {
		const stores = createStores();
		const existingAvailability = {
			id: 'av-existing',
			personnelId: 'p1',
			startDate: '2026-04-01',
			endDate: '2026-04-01'
		} as AvailabilityEntry;
		const incomingAvailability = {
			id: 'av-incoming',
			personnelId: 'p2',
			startDate: '2026-05-01',
			endDate: '2026-05-01'
		} as AvailabilityEntry;
		const existingSpecialDay = { id: 'sd-existing', name: 'Existing', date: '2026-04-01' } as SpecialDay;
		const incomingSpecialDay = { id: 'sd-incoming', name: 'Incoming', date: '2026-05-01' } as SpecialDay;
		const outsideAssignment = {
			id: 'da-outside',
			date: '2026-04-30',
			assignmentTypeId: 'at1',
			assigneeId: 'p1'
		} as DailyAssignment;
		const replacedInsideAssignment = {
			id: 'da-replaced',
			date: '2026-05-03',
			assignmentTypeId: 'at1',
			assigneeId: 'p1'
		} as DailyAssignment;
		const incomingAssignment = {
			id: 'da-incoming',
			date: '2026-05-03',
			assignmentTypeId: 'at1',
			assigneeId: 'p2'
		} as DailyAssignment;
		const assignmentType = { id: 'at1', name: 'CQ' } as AssignmentType;

		stores.availabilityEntriesStore.load([existingAvailability], 'org-1');
		stores.specialDaysStore.load([existingSpecialDay], 'org-1');
		stores.calendarAssignmentsStore.load([assignmentType], [outsideAssignment, replacedInsideAssignment], 'org-1');

		const hydration: CalendarWorkspaceHydration = {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel:1', items: [] },
			groups: { snapshotKey: 'groups:1', items: [] },
			statusTypes: { snapshotKey: 'status-types:1', items: [] },
			availabilityEntries: { snapshotKey: 'availability:1', items: [incomingAvailability], range: MAY },
			specialDays: { snapshotKey: 'special-days:1', items: [incomingSpecialDay], range: MAY },
			calendarAssignments: {
				snapshotKey: 'assignments:1',
				range: MAY,
				items: {
					types: [assignmentType],
					assignments: [incomingAssignment]
				}
			},
			pinnedGroups: { snapshotKey: 'pinned:1', items: ['Alpha'] }
		};

		await createCalendarWorkspaceHydrator().hydrate(hydration, stores);

		expect(stores.availabilityEntriesStore.items).toEqual([existingAvailability, incomingAvailability]);
		expect(stores.specialDaysStore.items).toEqual([existingSpecialDay, incomingSpecialDay]);
		expect(stores.calendarAssignmentsStore.assignments).toEqual([outsideAssignment, incomingAssignment]);
		expect(stores.calendarAssignmentsStore.orgId).toBe('org-1');
		expect(stores.pinnedGroupsStore.items).toEqual(['Alpha']);
	});

	it('keeps a status edit confirmed while an older snapshot was in flight', async () => {
		const leave = { id: 'st-1', name: 'Leave' } as StatusType;
		const statusTypesStore = createStore<StatusType>({
			resource: 'status-types',
			adapter: createMockAdapter<StatusType>({ update: async (id, data) => ({ ...leave, ...data, id }) })
		});
		statusTypesStore.load([leave], 'org-1');
		const snapshot = Promise.withResolvers<StatusType[]>();

		const hydrating = createCalendarWorkspaceHydrator().hydrate(
			hydrationWith({
				statusTypes: { snapshotKey: 'status-types:1', items: snapshot.promise }
			}),
			{ ...createStores(), statusTypesStore: collectionSnapshots(statusTypesStore) }
		);
		await statusTypesStore.update('st-1', { name: 'Annual Leave' });
		snapshot.resolve([leave]);
		await hydrating;

		expect(statusTypesStore.items.map((type) => type.name)).toEqual(['Annual Leave']);
	});

	it('keeps rows on screen while a refresh streams for the Organization a store already shows', async () => {
		const stores = createStores();
		const shown = {
			id: 'shown',
			personnelId: 'p1',
			startDate: '2026-05-02',
			endDate: '2026-05-02'
		} as AvailabilityEntry;
		const refreshed = { ...shown, id: 'refreshed' };
		stores.availabilityEntriesStore.load([shown], 'org-1');
		let resolveEntries!: (entries: AvailabilityEntry[]) => void;
		const entries = new Promise<AvailabilityEntry[]>((resolve) => {
			resolveEntries = resolve;
		});
		const streaming = (orgId: string) =>
			hydrationWith({
				orgId,
				availabilityEntries: { snapshotKey: `availability:${orgId}`, items: entries, range: MAY }
			});

		const refresh = createCalendarWorkspaceHydrator().hydrate(streaming('org-1'), stores, { keepRows: true });
		expect(stores.availabilityEntriesStore.loading).toBe(false);
		expect(stores.availabilityEntriesStore.items).toEqual([shown]);

		const otherOrganization = createCalendarWorkspaceHydrator().hydrate(streaming('org-2'), stores);
		expect(stores.availabilityEntriesStore.loading).toBe(true);

		resolveEntries([refreshed]);
		await Promise.all([refresh, otherOrganization]);
		expect(stores.availabilityEntriesStore.loading).toBe(false);
	});

	it('clears prior Calendar data and cancels pending hydration when access is revoked', async () => {
		const stores = createStores();
		const oldEntry = { id: 'old', personnelId: 'p1' } as AvailabilityEntry;
		const lateEntry = { id: 'late', personnelId: 'p1' } as AvailabilityEntry;
		stores.availabilityEntriesStore.load([oldEntry], 'org-1');
		stores.calendarAssignmentsStore.load([{ id: 'type-1' } as AssignmentType], [], 'org-1');
		stores.personnelStore.load([{ id: 'p1' } as Personnel], 'org-1');
		let resolveEntries!: (entries: AvailabilityEntry[]) => void;
		const entries = new Promise<AvailabilityEntry[]>((resolve) => {
			resolveEntries = resolve;
		});
		const hydrator = createCalendarWorkspaceHydrator();
		const pending = hydrator.hydrate(
			hydrationWith({
				availabilityEntries: { snapshotKey: 'availability:late', items: entries, range: MAY }
			}),
			stores
		);

		hydrator.restrict(stores);
		resolveEntries([lateEntry]);
		await pending;

		expect(stores.availabilityEntriesStore.items).toEqual([]);
		expect(stores.availabilityEntriesStore.loading).toBe(false);
		expect(stores.calendarAssignmentsStore.types).toEqual([]);
		expect(stores.personnelStore.items).toEqual([]);
	});
});
