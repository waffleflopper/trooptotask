// @vitest-environment happy-dom
import { createClientAccess } from '$lib/access/clientAccess';
import { flushSync } from 'svelte';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { resetHistory } from '$lib/test-support/shallowHistory.svelte';
import { toastStore } from '$lib/stores/toast.svelte';
import CalendarPageView from './CalendarPageView.svelte';
import CalendarAgenda from './calendar-agenda/CalendarAgenda.svelte';
import type { AgendaDay } from '../utils/calendarAgenda';
import { CalendarPageContext, type CalendarPageData } from '../contexts/CalendarPageContext.svelte';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { statusTypesStore } from '$features/calendar/stores/statusTypes.svelte';
import { calendarStore } from '../stores/calendar.svelte';
import { groupsStore } from '$features/personnel';
import type { Personnel } from '$features/personnel/contracts';

const gotoMock = vi.hoisted(() => vi.fn());

const navigated = vi.hoisted(() => ({
	callbacks: [] as Array<(navigation: { type: string; shallow: boolean }) => void>,
	byHistory: false
}));

vi.mock('$lib/web/openingNavigation', () => ({ isOpenedByHistory: () => navigated.byHistory }));

vi.mock('$app/state', async () => ({
	page: (await import('$lib/test-support/shallowHistory.svelte')).page
}));
vi.mock('$app/navigation', async (importOriginal) => {
	const history = await import('$lib/test-support/shallowHistory.svelte');
	return {
		...(await importOriginal<typeof import('$app/navigation')>()),
		afterNavigate: (callback: (typeof navigated.callbacks)[number]) => navigated.callbacks.push(callback),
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

	describe('browser Back from the status editor', () => {
		async function openEditor() {
			const statusTypes = statusTypesStore as unknown as { items: unknown[] };
			statusTypes.items = [
				{ id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#ffffff', shortLabel: null, sortOrder: 0 }
			];
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });
			ctx.handleCellClick(filterPersonnel[0], new Date(2026, 9, 20));
			await screen.findByRole('dialog', { name: 'Set Personnel Status' });
			return ctx;
		}
		const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

		it('never shows the form when Back arrives before it has loaded', async () => {
			const statusTypes = statusTypesStore as unknown as { items: unknown[] };
			statusTypes.items = [
				{ id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#ffffff', shortLabel: null, sortOrder: 0 }
			];
			const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
			const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
			render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });

			ctx.handleCellClick(filterPersonnel[0], new Date(2026, 9, 20));
			expect(ctx.editorEntryHeld).toBe(true);
			history.back();
			await settle();

			expect(screen.queryByRole('dialog', { name: 'Set Personnel Status' })).toBeNull();
			expect(ctx.editor).toBeNull();
		});

		it("stays on the Calendar when Forward returns to a closed form and the reader's access then changes", async () => {
			const ctx = await openEditor();
			ctx.closeEditor();
			history.go(1);
			expect(ctx.editorEntryHeld).toBe(true);

			ctx.closeEditor();

			expect(ctx.editorEntryHeld).toBe(true);
		});

		it('closes a form with nothing entered', async () => {
			const ctx = await openEditor();

			history.back();
			await settle();

			expect(screen.queryByRole('dialog', { name: 'Set Personnel Status' })).toBeNull();
			expect(ctx.editor).toBeNull();
		});

		it('keeps a form with an entry, with the entry, and says why', async () => {
			const info = vi.spyOn(toastStore, 'info').mockReturnValue(1);
			const ctx = await openEditor();
			await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'Back Friday' } });

			history.back();
			await settle();

			expect(screen.getByRole('dialog', { name: 'Set Personnel Status' })).toBeTruthy();
			expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('Back Friday');
			expect(ctx.editorEntryHeld).toBe(true);
			expect(info).toHaveBeenCalledWith('Save or cancel your changes before leaving.');
		});
	});
});

describe('Calendar opened from another page', () => {
	function openAgenda(opened: boolean) {
		navigated.byHistory = opened;
		calendarStore.goToDay(new Date());
		// A phone: the page scrolls and the list does not.
		const style = document.head.appendChild(document.createElement('style'));
		style.textContent = '[data-testid=calendar-agenda] { overflow-y: visible; }';
		onTestFinished(() => style.remove());
		const scrollTo = vi.fn();
		vi.stubGlobal('scrollTo', scrollTo);
		vi.stubGlobal('innerHeight', 844);
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			}
		);
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
			return { top: this.hasAttribute('data-today') ? 1200 : 0, bottom: 0, height: 0 } as DOMRect;
		});
		const data = { ...mockData, personnel: filterPersonnel, allPersonnel: filterPersonnel };
		const ctx = makeContext(data, makeMockOrg({ userRole: 'admin' }));
		ctx.setViewMode('agenda');
		render(CalendarPageView, { props: { ctx, data: { orgId: 'org1', orgName: 'Test Org' } } });
		return scrollTo;
	}
	afterEach(() => (navigated.byHistory = false));

	it('shows today when a link opened it, even right after a Back from another page', () => {
		expect(openAgenda(false)).toHaveBeenCalled();
	});

	it('leaves the page where browser Back put it', () => {
		expect(openAgenda(true)).not.toHaveBeenCalled();
	});
});

describe('CalendarAgenda opening on today', () => {
	const week = (todayIndex: number | null, firstDay = 14): AgendaDay[] =>
		Array.from({ length: 7 }, (_, index) => ({
			date: new Date(2026, 11, firstDay + index),
			dateKey: `2026-12-${firstDay + index}`,
			today: index === todayIndex,
			available: 3,
			total: 3,
			people: []
		}));
	let resize: () => void = () => {};
	let scrollTo: ReturnType<typeof vi.fn>;
	let style: HTMLStyleElement;

	beforeEach(() => {
		navigated.callbacks = [];
		navigated.byHistory = false;
		scrollTo = vi.fn();
		vi.stubGlobal('scrollTo', scrollTo);
		vi.stubGlobal('innerHeight', 844);
		vi.stubGlobal(
			'ResizeObserver',
			class {
				constructor(callback: () => void) {
					resize = callback;
				}
				observe() {}
				disconnect() {}
			}
		);
		// A phone: the page scrolls and the list does not. Today's card is far below the fold.
		style = document.head.appendChild(document.createElement('style'));
		style.textContent =
			'[data-testid=calendar-agenda] { overflow-y: visible; } [data-today] { scroll-margin-top: 56px; scroll-margin-bottom: 83px; }';
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
			return { top: this.hasAttribute('data-today') ? 1200 : 0, bottom: 0, height: 0 } as DOMRect;
		});
	});
	afterEach(() => style.remove());

	const open = (
		props: Partial<{ days: AgendaDay[]; todayRequested: boolean; onTodayShown: () => void; restored: boolean }> = {}
	) => render(CalendarAgenda, { days: week(6), rosterEmpty: null, onClearFilters: vi.fn(), ...props });

	it('brings today under the pinned header when it opens below the fold', () => {
		open();

		expect(scrollTo).toHaveBeenCalledWith({ top: 1200 - 56 - 12, behavior: 'instant' });
	});

	it('leaves the view alone when the period has no today', () => {
		open({ days: week(null) });

		expect(scrollTo).not.toHaveBeenCalled();
	});

	it('leaves a page alone that opens already scrolled', () => {
		vi.stubGlobal('scrollY', 300);
		open();

		expect(scrollTo).not.toHaveBeenCalled();
	});

	it('brings today back after a link to the Calendar scrolled the page to the top', () => {
		scrollTo.mockImplementation(({ top }: { top: number }) => vi.stubGlobal('scrollY', top));
		vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(3000);
		open();
		expect(scrollY).toBe(1200 - 56 - 12);

		// SvelteKit puts the page at the top once the new page is in place, then says the navigation has ended.
		vi.stubGlobal('scrollY', 0);
		navigated.callbacks.forEach((callback) => callback({ type: 'link', shallow: false }));

		expect(scrollY).toBe(1200 - 56 - 12);
	});

	it('leaves a person who scrolled to the top there when an editor opens', () => {
		scrollTo.mockImplementation(({ top }: { top: number }) => vi.stubGlobal('scrollY', top));
		vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(3000);
		open();

		vi.stubGlobal('scrollY', 0);
		navigated.callbacks.forEach((callback) => callback({ type: 'goto', shallow: true }));

		expect(scrollY).toBe(0);
	});

	it('leaves the page where browser Back put it, even at the top', () => {
		open({ restored: true });
		navigated.callbacks.forEach((callback) => callback({ type: 'popstate', shallow: false }));
		resize();

		expect(scrollTo).not.toHaveBeenCalled();
	});

	it('brings the card back while the page settles, and stops once anything else has moved the view', () => {
		open();
		scrollTo.mockClear();

		resize();
		expect(scrollTo).toHaveBeenCalledOnce();

		// A screen reader or a scrollbar moves the view without a wheel, touch or key event.
		vi.stubGlobal('scrollY', 200);
		scrollTo.mockClear();
		resize();
		expect(scrollTo).not.toHaveBeenCalled();
	});

	it('keeps settling when the browser only held the view inside a page that got shorter', () => {
		scrollTo.mockImplementation(({ top }: { top: number }) => vi.stubGlobal('scrollY', top));
		const height = vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(844 + 900);
		open();
		expect(scrollY).toBe(1200 - 56 - 12);
		scrollTo.mockClear();

		// The page lost 244px of height and the browser pulled the view in to the end.
		height.mockReturnValue(844 + 900 - 244);
		vi.stubGlobal('scrollY', 900 - 244);
		resize();

		expect(scrollTo).toHaveBeenCalledOnce();
	});

	it('starts a different week at its top, and leaves a refreshed one where it is', async () => {
		style.textContent = '[data-testid=calendar-agenda] { overflow-y: auto; }';
		const scrollBox = vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(() => {});
		const { rerender } = open();
		expect(scrollBox).toHaveBeenCalledWith({ top: 1200 - 12, behavior: 'instant' });
		scrollBox.mockClear();

		await rerender({ days: week(6) });
		expect(scrollBox).not.toHaveBeenCalled();

		await rerender({ days: week(null, 21) });
		expect(scrollBox).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'instant' });
	});

	it('brings today into view when Today is pressed, even after the person has scrolled', async () => {
		const onTodayShown = vi.fn();
		vi.stubGlobal('scrollY', 300);
		const { rerender } = open({ onTodayShown });
		expect(scrollTo).not.toHaveBeenCalled();

		await rerender({ todayRequested: true });

		expect(scrollTo).toHaveBeenCalledOnce();
		expect(onTodayShown).toHaveBeenCalledOnce();
	});

	it('keeps the request for Today until the period that holds it has loaded', async () => {
		const onTodayShown = vi.fn();
		const { rerender } = open({ days: week(null), todayRequested: true, onTodayShown });
		expect(onTodayShown).not.toHaveBeenCalled();

		await rerender({ days: week(6) });

		expect(onTodayShown).toHaveBeenCalledOnce();
	});
});
