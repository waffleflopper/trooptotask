// @vitest-environment happy-dom
import { createClientAccess } from '$lib/access/clientAccess';
import { flushSync } from 'svelte';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { resetHistory } from '$lib/test-support/shallowHistory.svelte';
import CalendarPageView from './CalendarPageView.svelte';
import { CalendarPageContext, type CalendarPageData } from '../contexts/CalendarPageContext.svelte';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { statusTypesStore } from '$features/calendar/stores/statusTypes.svelte';
import { calendarStore } from '../stores/calendar.svelte';
import { groupsStore } from '$features/personnel';
import type { Personnel } from '$features/personnel/contracts';

const gotoMock = vi.hoisted(() => vi.fn());

vi.mock('$app/state', async () => ({ page: (await import('$lib/test-support/shallowHistory.svelte')).page }));
vi.mock('$app/navigation', async (importOriginal) => {
	const history = await import('$lib/test-support/shallowHistory.svelte');
	return {
		...(await importOriginal<typeof import('$app/navigation')>()),
		goto: (href: string, options?: Parameters<typeof history.goto>[1]) =>
			options?.shallow ? history.goto(href, options) : gotoMock(href, options)
	};
});

vi.mock('$features/calendar/taskings/taskingRequests', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/calendar/taskings/taskingRequests')>()),
	transitionTaskingRequest: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('$features/calendar/stores/availability.svelte', () => ({
	availabilityStore: { items: [], load: vi.fn() }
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

beforeEach(resetHistory);

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	calendarStore.goToMonth(new Date().getFullYear(), new Date().getMonth());
	(groupsStore as unknown as { items: unknown[] }).items = [];
});

function resizeGrip(bar: HTMLElement, edge: 'start' | 'end'): HTMLElement | null {
	return bar.parentElement!.querySelector<HTMLElement>(`[data-edge="${edge}"]`);
}

const mockData: CalendarPageData = {
	orgId: 'org1',
	orgName: 'Test Org',
	userId: 'user1',
	reread: async () => 'read',
	personnel: [],
	allPersonnel: []
};

const filterPersonnel: Personnel[] = [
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

function makeContext(
	data: ConstructorParameters<typeof CalendarPageContext>[0],
	org: ConstructorParameters<typeof CalendarPageContext>[1]
) {
	return new CalendarPageContext(data, org, vi.fn());
}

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

describe('CalendarPageView', () => {
	describe('status codes on a Month bar', () => {
		const stores = { availability: availabilityStore, statusTypes: statusTypesStore } as unknown as {
			availability: { items: unknown[] };
			statusTypes: { items: unknown[] };
		};

		function seed(shortLabel: string | null) {
			calendarStore.goToMonth(2026, 9);
			stores.statusTypes.items = [
				{ id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#ffffff', shortLabel, sortOrder: 0 }
			];
			stores.availability.items = [
				{
					id: 'a1',
					personnelId: 'p1',
					statusTypeId: 'leave',
					startDate: '2026-10-20',
					endDate: '2026-10-23',
					note: null
				}
			];
		}

		function renderCalendar(view: 'month' | 'week') {
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			ctx.setViewMode(view);
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });
			return ctx;
		}

		afterEach(() => {
			stores.statusTypes.items = [];
			stores.availability.items = [];
		});

		// Which text a phone shows is decided by CSS breakpoints, so this covers the content and the accessible
		// name. Pinning and fit rest on the phone captures in the pull request.
		it("carries the unit's One-day label and keeps the full status name for assistive technology", () => {
			seed('LV');
			renderCalendar('month');

			const bar = screen.getByRole('button', { name: 'SGT Smith, Alice, Leave, 20 to 23 October 2026, 4 days' });
			expect(within(bar).getByText('LV')).toBeTruthy();
		});

		it('falls back to the first three letters of the status name', () => {
			seed(null);
			renderCalendar('month');

			const bar = screen.getByRole('button', { name: 'SGT Smith, Alice, Leave, 20 to 23 October 2026, 4 days' });
			expect(within(bar).getByText('LEA')).toBeTruthy();
		});

		it('keeps the full status text when Show Status Text is on', () => {
			seed('LV');
			const ctx = renderCalendar('month');
			ctx.showStatusText = true;
			flushSync();

			const bar = screen.getByRole('button', { name: 'SGT Smith, Alice, Leave, 20 to 23 October 2026, 4 days' });
			expect(within(bar).queryByText('LV')).toBeNull();
			expect(within(bar).getByText('Leave')).toBeTruthy();
		});
	});

	describe.each(['month', 'week'] as const)('row height with larger text in %s', (view) => {
		afterEach(() => {
			document.documentElement.style.fontSize = '';
		});

		// The name, badges and bars are rem, so a row that stays a fixed 44px clips the surname at 200% text.
		function personRowHeight(rootFontSize: string) {
			document.documentElement.style.fontSize = rootFontSize;
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			ctx.setViewMode(view);
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });
			const row = document.querySelector<HTMLElement>('[data-person-id]')!.closest<HTMLElement>('.virtual-row')!;
			return row.style.getPropertyValue('--row-height');
		}

		it('keeps 44px rows at the default text size', () => {
			expect(personRowHeight('16px')).toBe('44px');
		});

		it('doubles the row height when the root text is 200%', () => {
			expect(personRowHeight('32px')).toBe('88px');
		});
	});

	describe.each(['month', 'week'] as const)('Show Personnel Roles in %s', (view) => {
		function renderRoles(showRoles: boolean) {
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			ctx.setViewMode(view);
			ctx.showPersonnelRoles = showRoles;
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });
		}

		// Where the role sits on a phone is a CSS breakpoint; this covers that the setting still shows and hides it.
		it("shows a person's role when the setting is on", () => {
			renderRoles(true);
			expect(screen.getAllByText('Medic').length).toBeGreaterThan(0);
		});

		it('shows no role when the setting is off', () => {
			renderRoles(false);
			expect(screen.queryAllByText('Medic')).toHaveLength(0);
		});
	});

	it('gives grips only to an entry opened from its own bar, and edits a hidden one by its dates', async () => {
		calendarStore.goToMonth(2026, 9);
		const stores = { availability: availabilityStore, statusTypes: statusTypesStore } as unknown as {
			availability: { items: unknown[] };
			statusTypes: { items: unknown[] };
		};
		const entry = (id: string, startDate: string, endDate: string) => ({
			id,
			personnelId: 'p1',
			statusTypeId: 'leave',
			startDate,
			endDate,
			note: null
		});
		stores.statusTypes.items = [
			{ id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#ffffff', shortLabel: null, sortOrder: 0 }
		];
		stores.availability.items = [
			entry('long', '2026-10-01', '2026-10-08'),
			entry('middle', '2026-10-04', '2026-10-09'),
			entry('short', '2026-10-07', '2026-10-10')
		];
		try {
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			const save = vi.spyOn(ctx, 'saveAvailability').mockResolvedValue('saved');
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });

			const long = screen.getByRole('button', { name: 'SGT Smith, Alice, Leave, 1 to 8 October 2026, 8 days' });
			expect(resizeGrip(long, 'end')).toBeNull();
			await fireEvent.click(long);
			await screen.findByRole('dialog', { name: 'Leave, SGT Smith' });
			expect(resizeGrip(long, 'start')).not.toBeNull();
			expect(resizeGrip(long, 'end')).not.toBeNull();
			await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

			await fireEvent.click(
				screen.getByRole('button', { name: 'SGT Smith, Alice, 2 more entries, 4 to 10 October 2026' })
			);
			const overflow = await screen.findByRole('dialog', { name: '2 more entries, SGT Smith' });
			await fireEvent.click(within(overflow).getByRole('button', { name: 'Leave, 7 to 10 October 2026, 4 days' }));
			const hidden = await screen.findByRole('dialog', { name: 'Leave, SGT Smith' });

			expect(document.querySelector('[data-edge]')).toBeNull();
			await fireEvent.click(within(hidden).getByRole('button', { name: 'Edit details' }));
			const editor = await screen.findByRole('dialog', { name: 'Set Personnel Status' });
			await fireEvent.click(within(editor).getByRole('button', { name: 'Update Status' }));

			expect(save.mock.calls).toEqual([
				[
					{
						kind: 'update',
						entry: entry('short', '2026-10-07', '2026-10-10'),
						changes: { statusTypeId: 'leave', startDate: '2026-10-07', endDate: '2026-10-10', note: null }
					}
				]
			]);
		} finally {
			stores.statusTypes.items = [];
			stores.availability.items = [];
		}
	});

	it('saves the dragged days with the status whose number is pressed', async () => {
		calendarStore.goToMonth(2026, 9);
		const statusTypes = statusTypesStore as unknown as { items: unknown[] };
		statusTypes.items = [
			{ id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#ffffff', shortLabel: null, sortOrder: 0 }
		];
		const rect = vi
			.spyOn(Element.prototype, 'getBoundingClientRect')
			.mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 310, height: 36 }));
		try {
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			const save = vi.spyOn(ctx, 'saveAvailability').mockResolvedValue('saved');
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });

			const pointer = { button: 0, pointerId: 1, pointerType: 'mouse' };
			await fireEvent.pointerDown(
				screen.getByRole('button', { name: 'SGT Smith, Alice, Wednesday, October 21, 2026' }),
				{ ...pointer, clientX: 205 }
			);
			await fireEvent.pointerMove(window, { ...pointer, clientX: 275 });
			await fireEvent.pointerUp(window, { ...pointer, clientX: 275 });
			await fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Add status, Wed 21 – Wed 28 Oct' }), {
				key: '1'
			});

			expect(save.mock.calls).toEqual([
				[
					{
						kind: 'create',
						record: {
							personnelId: 'p1',
							statusTypeId: 'leave',
							startDate: '2026-10-21',
							endDate: '2026-10-28',
							note: null
						}
					}
				]
			]);
			expect(screen.queryByRole('dialog')).toBeNull();
		} finally {
			rect.mockRestore();
			statusTypes.items = [];
		}
	});

	it('moves the end of an opened bar to the day it is dragged to', async () => {
		calendarStore.goToMonth(2026, 9);
		const stores = { availability: availabilityStore, statusTypes: statusTypesStore } as unknown as {
			availability: { items: unknown[] };
			statusTypes: { items: unknown[] };
		};
		const leave = {
			id: 'entry-1',
			personnelId: 'p1',
			statusTypeId: 'leave',
			startDate: '2026-10-20',
			endDate: '2026-10-23',
			note: null
		};
		stores.statusTypes.items = [
			{ id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#ffffff', shortLabel: null, sortOrder: 0 }
		];
		stores.availability.items = [leave];
		const rect = vi
			.spyOn(Element.prototype, 'getBoundingClientRect')
			.mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 310, height: 36 }));
		try {
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			const save = vi.spyOn(ctx, 'saveAvailability').mockResolvedValue('saved');
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });

			const bar = screen.getByRole('button', { name: 'SGT Smith, Alice, Leave, 20 to 23 October 2026, 4 days' });
			await fireEvent.click(bar);
			await screen.findByRole('dialog', { name: 'Leave, SGT Smith' });
			const pointer = { button: 0, pointerId: 1, pointerType: 'mouse' };
			await fireEvent.pointerDown(resizeGrip(bar, 'end')!, { ...pointer, clientX: 225 });
			await fireEvent.pointerMove(window, { ...pointer, clientX: 255 });
			await fireEvent.pointerUp(window, { ...pointer, clientX: 255 });

			expect(save.mock.calls).toEqual([
				[
					{
						kind: 'update',
						entry: leave,
						changes: { statusTypeId: 'leave', startDate: '2026-10-20', endDate: '2026-10-26', note: null }
					}
				]
			]);
		} finally {
			rect.mockRestore();
			stores.statusTypes.items = [];
			stores.availability.items = [];
		}
	});
});
