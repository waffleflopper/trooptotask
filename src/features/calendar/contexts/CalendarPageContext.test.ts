import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import {
	CalendarPageContext,
	type CalendarPageData,
	type CalendarPageAccess,
	type CalendarDisplayPreferences
} from './CalendarPageContext.svelte';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { statusTypesStore } from '$features/calendar/stores/statusTypes.svelte';
import { groupsStore } from '$features/personnel';
import { historyLength, page, resetHistory } from '$lib/test-support/shallowHistory.svelte';
import type { Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import { toastStore } from '$lib/stores/toast.svelte';

vi.mock('$app/state', async () => ({ page: (await import('$lib/test-support/shallowHistory.svelte')).page }));
vi.mock('$app/navigation', async () => ({
	goto: (await import('$lib/test-support/shallowHistory.svelte')).goto,
	invalidate: vi.fn()
}));
vi.mock('$features/calendar/stores/availability.svelte', () => ({
	availabilityStore: {
		items: [],
		orgId: '',
		load: vi.fn(),
		add: vi.fn(),
		updateOrThrow: vi.fn(),
		removeBool: vi.fn(),
		beginRead: () => ({ reconcile: (snapshot: unknown[]) => snapshot, close: () => {} })
	}
}));
vi.mock('$features/calendar/stores/dailyAssignments.svelte', () => ({
	dailyAssignmentsStore: { assignments: [], types: [], load: vi.fn() }
}));
vi.mock('$features/calendar/stores/specialDays.svelte', () => ({
	specialDaysStore: { items: [], load: vi.fn() }
}));
vi.mock('$features/calendar/stores/statusTypes.svelte', () => ({
	statusTypesStore: {
		items: [] as Array<{ archivedAt?: string | null }>,
		get active() {
			return this.items.filter((type) => !type.archivedAt);
		},
		load: vi.fn()
	}
}));
vi.mock('$features/personnel', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/personnel')>()),
	groupsStore: { items: [], orgId: 'org1' }
}));

const savePreferences = vi.fn<(patch: Partial<CalendarDisplayPreferences>) => void>();
function makeContext(data: CalendarPageData | (() => CalendarPageData), org: CalendarPageAccess, today?: string) {
	return new CalendarPageContext(data, org, savePreferences, today);
}

const mockPersonnel: Personnel[] = [
	{
		id: 'p1',
		firstName: 'Alice',
		lastName: 'Smith',
		rank: 'SGT',
		groupId: 'g1',
		groupName: 'Alpha',
		clinicRole: '',
		mos: '11B'
	},
	{
		id: 'p2',
		firstName: 'Bob',
		lastName: 'Jones',
		rank: 'SSG',
		groupId: 'g2',
		groupName: 'Bravo',
		clinicRole: 'Medic',
		mos: '68W'
	}
];

const reread = vi.fn<CalendarPageData['reread']>();

const mockData: CalendarPageData = {
	orgId: 'org1',
	orgName: 'Test Org',
	userId: 'user1',
	reread: (coverage) => reread(coverage),
	personnel: mockPersonnel,
	allPersonnel: mockPersonnel
};

function makeMockOrg(
	overrides: {
		userRole?: 'owner' | 'admin' | 'member';
		capabilityMap?: import('$lib/access/memberAccessShape').CapabilityMap;
		scopeSet?: import('$lib/access/memberAccessShape').ScopeSet;
	} = {}
) {
	const role = overrides.userRole ?? 'member';
	const isPrivileged = role === 'owner' || role === 'admin';
	return {
		userId: 'user1',
		...createClientAccess({
			membershipRole: role,
			capabilityMap:
				overrides.capabilityMap ?? (isPrivileged ? createCapabilityMap('configure') : createCapabilityMap('view')),
			scopeSet: overrides.scopeSet
		})
	};
}

describe('CalendarPageContext', () => {
	let ctx: CalendarPageContext;
	let org: CalendarPageAccess;

	beforeEach(() => {
		org = makeMockOrg();
		savePreferences.mockClear();
		resetHistory();
		reread.mockReset();
		vi.mocked(availabilityStore.load).mockReset();
		vi.mocked(availabilityStore.add).mockReset();
		vi.mocked(availabilityStore.updateOrThrow).mockReset();
		vi.mocked(availabilityStore.removeBool).mockReset();
		vi.restoreAllMocks();
		ctx = makeContext(mockData, org);
	});

	describe('permission flags', () => {
		it('canManageConfig is false when not owner/admin/fullEditor', () => {
			expect(ctx.canManageConfig).toBe(false);
		});

		it('canManageConfig is true for owner', () => {
			const ownerCtx = makeContext(mockData, makeMockOrg({ userRole: 'owner' }));
			expect(ownerCtx.canManageConfig).toBe(true);
		});

		it('canManageConfig is true for admin', () => {
			const adminCtx = makeContext(mockData, makeMockOrg({ userRole: 'admin' }));
			expect(adminCtx.canManageConfig).toBe(true);
		});

		it('canManageConfig is true for Calendar configure capability', () => {
			const editorCtx = makeContext(
				mockData,
				makeMockOrg({
					capabilityMap: {
						calendar: 'configure',
						personnel: 'view',
						training: 'view',
						criticalTasks: 'view',
						onboarding: 'view',
						ratingScheme: 'view'
					}
				})
			);
			expect(editorCtx.canManageConfig).toBe(true);
		});

		it('allows Calendar operate affordances', () => {
			const operatorCtx = makeContext(
				mockData,
				makeMockOrg({
					capabilityMap: {
						calendar: 'operate',
						personnel: 'view',
						training: 'view',
						criticalTasks: 'view',
						onboarding: 'view',
						ratingScheme: 'view'
					}
				})
			);

			expect(operatorCtx.canManageAvailability).toBe(true);
			expect(operatorCtx.canManageAssignments).toBe(true);
		});

		it('allows group-scoped Calendar managers to view and manage the scoped workspace', () => {
			const scopedManagerCtx = makeContext(
				mockData,
				makeMockOrg({
					capabilityMap: {
						calendar: 'operate',
						personnel: 'view',
						training: 'view',
						criticalTasks: 'view',
						onboarding: 'view',
						ratingScheme: 'view'
					},
					scopeSet: { kind: 'groups', groupIds: ['g1'] }
				})
			);

			expect(scopedManagerCtx.canViewCalendar).toBe(true);
			expect(scopedManagerCtx.canManageAvailability).toBe(true);
			expect(scopedManagerCtx.canManageAssignments).toBe(true);
		});
	});

	const operateCapabilities = {
		calendar: 'operate',
		personnel: 'view',
		training: 'view',
		criticalTasks: 'view',
		onboarding: 'view',
		ratingScheme: 'view'
	} as const;

	describe('handleCellClick', () => {
		it('does nothing when Calendar operate policy denies availability changes', () => {
			const noEditCtx = makeContext(mockData, makeMockOrg());
			noEditCtx.handleCellClick(mockPersonnel[0], new Date());
			expect(noEditCtx.editor).toBeNull();
		});

		it('does nothing when person is outside the shared Scope Set', () => {
			const scopedCtx = makeContext(
				mockData,
				makeMockOrg({ capabilityMap: operateCapabilities, scopeSet: { kind: 'groups', groupIds: ['g2'] } })
			);
			scopedCtx.handleCellClick(mockPersonnel[0], new Date());
			expect(scopedCtx.editor).toBeNull();
		});
	});

	describe('scopedGroups', () => {
		const mutableGroups = groupsStore as unknown as { items: { id: string; name: string; sortOrder: number }[] };

		afterEach(() => {
			mutableGroups.items = [];
		});

		it('offers a Group-scoped caller only the Groups in their scope, and an organization caller all of them', () => {
			mutableGroups.items = [
				{ id: 'g1', name: 'Alpha', sortOrder: 0 },
				{ id: 'g2', name: 'Bravo', sortOrder: 1 }
			];

			const scoped = makeContext(mockData, makeMockOrg({ scopeSet: { kind: 'groups', groupIds: ['g2'] } }));
			const unscoped = makeContext(mockData, makeMockOrg());

			expect(scoped.scopedGroups.map((group) => group.name)).toEqual(['Bravo']);
			expect(unscoped.scopedGroups.map((group) => group.name)).toEqual(['Alpha', 'Bravo']);
		});
	});

	describe('handlePersonClick', () => {
		it('does nothing when Calendar operate policy denies availability changes', () => {
			const noEditCtx = makeContext(mockData, makeMockOrg());
			noEditCtx.handlePersonClick(mockPersonnel[0]);
			expect(noEditCtx.editor).toBeNull();
		});
	});

	describe('adding a status from a day', () => {
		it('offers it to a reader who can manage availability and not to one who cannot', () => {
			expect(makeContext(mockData, makeMockOrg({ capabilityMap: operateCapabilities })).canAddStatus).toBe(true);
			expect(makeContext(mockData, makeMockOrg()).canAddStatus).toBe(false);
		});

		it('offers a Group-scoped manager only the people in their Group', () => {
			const scopedCtx = makeContext(
				mockData,
				makeMockOrg({ capabilityMap: operateCapabilities, scopeSet: { kind: 'groups', groupIds: ['g2'] } })
			);

			scopedCtx.openAddStatus(new Date(2026, 2, 15));

			const people = scopedCtx.editor?.kind === 'pick' ? scopedCtx.editor.people.map((p) => p.id) : [];
			expect(people).toEqual(['p2']);
		});

		it('opens nothing for a reader who cannot manage availability', () => {
			const viewerCtx = makeContext(mockData, makeMockOrg());

			viewerCtx.openAddStatus(new Date(2026, 2, 15));

			expect(viewerCtx.editor).toBeNull();
			expect(historyLength()).toBe(1);
		});
	});

	describe('remembered status', () => {
		const status = (id: string, sortOrder: number): StatusType => ({
			id,
			name: id,
			color: '#16a34a',
			textColor: '#ffffff',
			shortLabel: null,
			rosterEffect: 'A',
			sortOrder,
			archivedAt: null
		});
		const record = {
			personnelId: 'p1',
			statusTypeId: 'sick',
			startDate: '2026-04-07',
			endDate: '2026-04-08',
			note: null as string | null
		};
		const stores = statusTypesStore as unknown as { items: StatusType[] };

		beforeEach(() => {
			stores.items = [status('leave', 0), status('sick', 1)];
		});

		afterEach(() => {
			stores.items = [];
		});

		it('offers an Undo that does nothing once the reader has left the Calendar', async () => {
			vi.mocked(availabilityStore.add).mockResolvedValueOnce({ id: 'saved-1', ...record });
			const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 0);
			const fetchMock = vi.fn();
			vi.stubGlobal('fetch', fetchMock);

			await ctx.saveAvailability({ kind: 'create', record });
			const undo = success.mock.calls[0][2];
			page.url = new URL('http://localhost/org/org1/personnel');
			undo?.onClick();
			page.url = new URL('http://localhost/org/org1/calendar');

			expect(undo?.label).toBe('Undo');
			expect(fetchMock).not.toHaveBeenCalled();
			vi.unstubAllGlobals();
		});

		it('does not record a status saved after the viewer moved to another Organization', async () => {
			const data = { ...mockData };
			const switching = makeContext(() => data, org);
			let resolveAdd!: (entry: typeof record & { id: string }) => void;
			vi.mocked(availabilityStore.add).mockImplementationOnce(() => new Promise((resolve) => (resolveAdd = resolve)));
			const pending = switching.saveAvailability({ kind: 'create', record });

			data.orgId = 'org2';
			resolveAdd({ id: 'saved-1', ...record });

			expect(await pending).toBe('stale');
			expect(switching.defaultStatusTypeId).toBe('leave');
			expect(savePreferences).not.toHaveBeenCalled();
		});
	});

	describe('openDutyPicker / closePopover', () => {
		const anchor = {} as HTMLElement;
		const date = new Date(2026, 9, 27);

		it('opens the duty picker only for assignment managers', () => {
			const viewer = makeContext(mockData, makeMockOrg());
			viewer.openDutyPicker('sd', date, anchor);
			expect(viewer.popover).toBeNull();

			const manager = makeContext(mockData, makeMockOrg({ userRole: 'admin' }));
			manager.openDutyPicker('sd', date, anchor);
			expect(manager.popover).toEqual({ kind: 'duty', typeId: 'sd', date, anchor });
			manager.closePopover();
			expect(manager.popover).toBeNull();
		});
	});

	describe('todayAvailability', () => {
		const TODAY = '2026-10-16';
		const leave = {
			id: 'leave',
			name: 'Leave',
			color: '#16a34a',
			textColor: '#ffffff',
			shortLabel: null,
			archivedAt: null,
			rosterEffect: 'A',
			sortOrder: 0
		} satisfies StatusType;
		const carol: Personnel = { ...mockPersonnel[0], id: 'p3', firstName: 'Carol', lastName: 'Diaz' };
		const roster = [...mockPersonnel, carol];
		const loaded = (rangeStart: string, rangeEnd: string): CalendarPageData => ({
			...mockData,
			calendar: { data: { rangeStart, rangeEnd, personnel: roster, allPersonnel: roster } },
			holds: ({ availability }) =>
				!availability || (availability.rangeStart >= rangeStart && availability.rangeEnd <= rangeEnd)
		});
		const entry = (id: string, personnelId: string, startDate: string, endDate: string): AvailabilityEntry => ({
			id,
			personnelId,
			statusTypeId: 'leave',
			startDate,
			endDate,
			note: null
		});
		const stores = { availability: availabilityStore, statusTypes: statusTypesStore } as unknown as {
			availability: { items: AvailabilityEntry[] };
			statusTypes: { items: StatusType[] };
		};

		beforeEach(() => {
			stores.statusTypes.items = [leave];
			stores.availability.items = [
				entry('a', 'p1', '2026-10-10', '2026-10-20'),
				entry('b', 'p1', '2026-10-16', '2026-10-16'),
				entry('c', 'p2', '2026-10-15', '2026-10-15')
			];
		});

		afterEach(() => {
			stores.statusTypes.items = [];
			stores.availability.items = [];
		});

		it('counts only the people in the viewer scope', () => {
			const scoped = makeContext(
				loaded('2026-09-01', '2026-11-30'),
				makeMockOrg({ scopeSet: { kind: 'groups', groupIds: ['g1'] } }),
				TODAY
			);

			expect(scoped.todayAvailability).toEqual({ date: new Date(2026, 9, 16), available: 1, total: 2 });
		});
	});

	describe('upcomingLossMap', () => {
		const TODAY = '2026-04-14';
		const IN_WINDOW = '2026-06-01';

		function makePersonWithEts(id: string, ets: string): (typeof mockPersonnel)[0] {
			return { ...mockPersonnel[0], id, ets } as (typeof mockPersonnel)[0];
		}

		it('shows no loss flags and reports warnings unavailable when the window could not be read', () => {
			const personnel = [makePersonWithEts('p1', IN_WINDOW)];
			const ctxLoss = makeContext(
				{
					...mockData,
					personnel,
					allPersonnel: personnel,
					calendar: { data: { personnel, lossWarningWindowDays: null } }
				},
				org,
				TODAY
			);
			expect([...ctxLoss.upcomingLossMap.keys()]).toEqual([]);
			expect(ctxLoss.lossWarningsUnavailable).toBe(true);
		});

		it('flags an ETS 60 days out but not 61 under a stored 60-day window', () => {
			const personnel = [makePersonWithEts('day-60', '2026-06-13'), makePersonWithEts('day-61', '2026-06-14')];
			const ctxLoss = makeContext(
				{
					...mockData,
					personnel,
					allPersonnel: personnel,
					calendar: { data: { personnel, lossWarningWindowDays: 60 } }
				},
				org,
				TODAY
			);
			expect([...ctxLoss.upcomingLossMap.keys()]).toEqual(['day-60']);
			expect(ctxLoss.lossWarningsUnavailable).toBe(false);
		});

		it('defaults to a 180-day window when lossWarningWindowDays is absent', () => {
			const personnel = [makePersonWithEts('p1', '2026-08-12')];
			const ctxLoss = makeContext({ ...mockData, personnel, allPersonnel: personnel }, org, TODAY);
			expect(ctxLoss.upcomingLossMap.has('p1')).toBe(true);
		});
	});
});
