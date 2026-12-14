// @vitest-environment happy-dom
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, cleanup, waitFor, act, within } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import AssignmentPlannerPage from './AssignmentPlannerPage.svelte';
import CalendarRangeHost from '../test-support/CalendarRangeHost.svelte';
import { calendarStore } from '$features/calendar/stores/calendar.svelte';
import type { CalendarWorkspaceData } from '$features/calendar/calendar.types';
import { dailyAssignmentsStore } from '$features/calendar/stores/dailyAssignments.svelte';
import { groupCatalogSnapshots } from '$features/personnel';
import type { CalendarOperationsPageAccess } from '../contracts';
import type { Personnel } from '$features/personnel/contracts';
import type { AssignmentType } from '$features/calendar/contracts';
import { stubToolbarWidths } from '$lib/test-support/toolbarWidths';

function makeOrg(overrides: Partial<ClientAccessFacts> = {}) {
	return {
		orgUrlSegment: 'org-1',
		...createClientAccess({ membershipRole: 'member', capabilityMap: createCapabilityMap('configure'), ...overrides })
	};
}

let mockOrg: CalendarOperationsPageAccess = makeOrg();

const assignmentTypes: AssignmentType[] = [
	{
		id: 'type-1',
		name: 'Charge of Quarters',
		shortName: 'CQ',
		assignTo: 'personnel',
		color: '#2563eb',
		poolRules: null,
		weekendMode: 'same',
		excusals: [],
		showOnCalendar: false,
		sortOrder: 0
	}
];

const modType: AssignmentType = {
	id: 'type-mod',
	name: 'Manager on Duty',
	shortName: 'MOD',
	assignTo: 'personnel',
	color: '#dc2626',
	poolRules: null,
	weekendMode: 'same',
	excusals: [],
	showOnCalendar: false,
	sortOrder: 0
};

const personnel: Personnel[] = [
	{
		id: 'person-1',
		firstName: 'Alex',
		lastName: 'Smith',
		rank: 'SGT',
		groupId: 'group-1',
		groupName: 'Alpha',
		clinicRole: '',
		mos: '11B'
	},
	{
		id: 'person-2',
		firstName: 'Jamie',
		lastName: 'Taylor',
		rank: 'CPT',
		groupId: 'group-1',
		groupName: 'Alpha',
		clinicRole: 'Provider',
		mos: 'PA'
	}
];

function routedFetch(
	rest: (url: string, init?: RequestInit) => Promise<Response>,
	rosters: () => Promise<Response> = async () => Response.json([])
) {
	return vi.fn((url: string, init?: RequestInit) => {
		if (url.includes('/api/duty-rosters/day')) return Promise.resolve(Response.json(null));
		return url.includes('/api/duty-rosters') ? rosters() : rest(url, init);
	});
}

function renderPage(
	data: {
		orgId: string;
		orgName?: string;
		personnel?: Personnel[];
		allPersonnel?: Personnel[];
		calendar?: {
			data: CalendarWorkspaceData & Exclude<ComponentProps<typeof CalendarRangeHost>['carried'], 'pending'>;
		};
	} = {
		orgId: 'org-1',
		orgName: 'Test Org',
		personnel,
		allPersonnel: personnel
	}
) {
	const calendar = data.calendar ?? {
		data: {
			personnel,
			allPersonnel: personnel,
			rangeStart: '2026-06-03',
			rangeEnd: '2026-10-31',
			availabilityRange: { rangeStart: '2026-09-01', rangeEnd: '2026-10-31' }
		}
	};
	const { rangeStart, rangeEnd, availabilityRange } = calendar.data;
	return render(CalendarRangeHost<ComponentProps<typeof AssignmentPlannerPage>>, {
		props: {
			component: AssignmentPlannerPage,
			orgId: data.orgId,
			carried: { rangeStart, rangeEnd, availabilityRange },
			props: { org: mockOrg, data: { ...data, calendar } }
		}
	});
}

beforeEach(() => {
	dailyAssignmentsStore.load([], [], '');
	vi.stubGlobal(
		'fetch',
		routedFetch(() => new Promise(() => {}))
	);
});

it('saves a Group duty chosen in a cell or the column menu by the Group id', async () => {
	mockOrg = makeOrg();
	calendarStore.goToMonth(2026, 8);
	const groupType = { ...modType, id: 'group-duty', name: 'Group Duty', shortName: 'GD', assignTo: 'group' as const };
	dailyAssignmentsStore.load([groupType], [], 'org-1');
	groupCatalogSnapshots.load(
		[
			{ id: 'group-alpha', name: 'Alpha Renamed', sortOrder: 0, parentId: null, depth: 1 as const },
			{ id: 'group-bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const }
		],
		'org-1'
	);
	const saved: Record<string, unknown>[] = [];
	const rosters = vi.fn(async () => Response.json([]));
	vi.stubGlobal(
		'fetch',
		routedFetch(async (_url, init) => {
			const payload = JSON.parse(String(init?.body));
			saved.push(payload);
			return Response.json(
				payload.records
					? { inserted: payload.records.map((row: object, index: number) => ({ id: `batch-${index}`, ...row })) }
					: { id: 'saved', ...payload }
			);
		}, rosters)
	);
	try {
		renderPage();
		await fireEvent.click(screen.getByRole('button', { name: /^Assign Group Duty, Tue 1 Sept?/ }));
		expect(await screen.findByRole('option', { name: 'Bravo' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('option', { name: 'Alpha Renamed' }));
		await waitFor(() => expect(saved).toHaveLength(1));
		expect(saved[0]).toMatchObject({ assignmentTypeId: 'group-duty', assigneeId: 'group-alpha' });

		await fireEvent.click(screen.getByRole('button', { name: 'Group Duty column actions' }));
		await fireEvent.change(await screen.findByLabelText('Assignee'), { target: { value: 'group-bravo' } });
		await fireEvent.click(screen.getByRole('button', { name: /^Fill \d+ days$/ }));
		await waitFor(() => expect(saved.some((payload) => Array.isArray(payload.records))).toBe(true));
		const batch = saved.find((payload) => Array.isArray(payload.records));
		const rows = batch?.records as Array<{ assigneeId: string; assignmentTypeId: string }>;
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.every((row) => row.assigneeId === 'group-bravo' && row.assignmentTypeId === 'group-duty')).toBe(true);
		await waitFor(() => expect(rosters).toHaveBeenCalledTimes(3));
	} finally {
		cleanup();
		vi.unstubAllGlobals();
	}
});

describe('planner roster replacement', () => {
	const preview = {
		date: '2026-10-20',
		replacing: { personId: 'person-1', count: 12, effect: { code: 'A', reason: 'Leave' } },
		nextUp: 'person-2',
		candidates: [{ personId: 'person-2', count: 9, adjacent: [] }],
		cantPull: [{ personId: 'person-1', count: 12, code: 'A', reason: 'Leave' }],
		selected: 'person-2',
		repicks: [{ date: '2026-10-23', was: 'person-2', personId: 'person-1' }],
		unfilled: []
	};
	const dutyRoster = {
		typeId: 'type-1',
		people: ['person-1', 'person-2'],
		effects: [{ code: 'A', reason: 'Leave' }],
		current: [{ track: 'all', standing: [0, 12, 1, 1, 9, 0] }],
		todayAssignee: null,
		excused: [],
		covered: ['2026-10-20'],
		swaps: [],
		conflicts: [{ date: '2026-10-20', personId: 'person-1', code: 'A', reason: 'Leave' }]
	};
	const planned = (id: string, date: string, assigneeId: string) => ({
		id,
		date,
		assignmentTypeId: 'type-1',
		assigneeId
	});

	function replacementFetch(
		replaceStatus: number,
		rangeAssignments: () => ReturnType<typeof planned>[],
		{ failedRanges = 0 } = {}
	) {
		const writes: unknown[] = [];
		const ranges = vi.fn();
		const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.endsWith('/replacement/preview')) return Response.json(preview);
			if (url.endsWith('/fill/preview')) {
				return Response.json({
					picks: [{ date: '2026-10-21', personId: 'person-2', count: 9, passedOver: [], returningFrom: null }],
					unfilled: []
				});
			}
			if (url.endsWith('/api/duty-rosters/replacement') || url.endsWith('/api/duty-rosters/fill')) {
				writes.push(JSON.parse(String(init?.body)));
				return Response.json({ message: 'The roster changed.' }, { status: replaceStatus });
			}
			if (url.includes('/api/duty-rosters/day')) return Response.json(null);
			if (url.includes('/api/duty-rosters')) return Response.json([dutyRoster]);
			if (url.includes('/api/calendar-range')) {
				ranges(url);
				if (ranges.mock.calls.length <= failedRanges) return new Response('', { status: 503 });
				return Response.json({
					rangeStart: '2026-10-01',
					rangeEnd: '2026-10-31',
					dailyAssignments: rangeAssignments()
				});
			}
			return new Promise<Response>(() => {});
		});
		return { fetcher, writes, ranges };
	}

	async function assignReplacement() {
		const panel = screen.getByRole('region', { name: /Conflicts/ });
		await fireEvent.click(
			await within(panel).findByRole('button', { name: 'Find replacement for Charge of Quarters, Tue 20 Oct' })
		);
		const dialog = await screen.findByRole('dialog', { name: /^Replace/ });
		await fireEvent.click(await within(dialog).findByRole('button', { name: 'Assign Taylor' }));
		return dialog;
	}

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 16) });
		mockOrg = makeOrg();
		calendarStore.goToMonth(2026, 9);
		dailyAssignmentsStore.load(
			assignmentTypes,
			[planned('a-20', '2026-10-20', 'person-1'), planned('a-23', '2026-10-23', 'person-2')],
			'org-1'
		);
	});
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('keeps a refused month locked through reopening, then retries without repeating the replacement', async () => {
		const { fetcher, writes, ranges } = replacementFetch(409, () => [planned('new', '2026-10-20', 'person-2')], {
			failedRanges: 2
		});
		vi.stubGlobal('fetch', fetcher);
		const page = renderPage();
		await assignReplacement();
		const retry = () => screen.findByRole('button', { name: 'Retry' });
		const fill = () => screen.getByRole('button', { name: 'Fill Charge of Quarters from roster' });
		await retry();
		expect(fill().hasAttribute('disabled')).toBe(true);
		page.unmount();
		renderPage();
		const button = await retry();
		expect(fill().hasAttribute('disabled')).toBe(true);
		expect(ranges).toHaveBeenCalledTimes(2);
		await fireEvent.click(button);
		expect(
			(await screen.findByRole('button', { name: /^Charge of Quarters, Tue 20 Oct: CPT Taylor/ })).hasAttribute(
				'disabled'
			)
		).toBe(false);
		expect(fill().hasAttribute('disabled')).toBe(false);
		expect(writes).toHaveLength(1);
	});

	it('sends who held each re-picked day in the preview so the server can tell an edit made since', async () => {
		const { fetcher, writes } = replacementFetch(409, () => []);
		vi.stubGlobal('fetch', fetcher);
		renderPage();

		await assignReplacement();

		await waitFor(() => expect(writes).toHaveLength(1));
		expect(writes[0]).toMatchObject({
			assigneeId: 'person-2',
			replacing: 'person-1',
			repicks: [{ date: '2026-10-23', was: 'person-2', personId: 'person-1' }]
		});
	});
});

describe('planner duty swaps', () => {
	const planned = (id: string, date: string, assigneeId: string) => ({
		id,
		date,
		assignmentTypeId: 'type-1',
		assigneeId
	});
	const dutyRoster = (swaps: unknown[]) => ({
		typeId: 'type-1',
		people: [],
		effects: [],
		current: null,
		todayAssignee: null,
		excused: [],
		covered: ['2026-10-20', '2026-10-23'],
		swaps,
		conflicts: []
	});
	const swapRecord = {
		id: 'swap-1',
		days: [
			{ date: '2026-10-20', heldBy: 'person-1' },
			{ date: '2026-10-23', heldBy: 'person-2' }
		]
	};
	const exchanged = [planned('a-20', '2026-10-20', 'person-2'), planned('a-23', '2026-10-23', 'person-1')];
	const restored = [planned('a-20', '2026-10-20', 'person-1'), planned('a-23', '2026-10-23', 'person-2')];

	function swapFetch(state: { swaps: unknown[]; fridayHolder?: string }, reply: (method: string) => Response) {
		const requests: { method: string; url: string; body?: unknown }[] = [];
		const monthReads = vi.fn();
		const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/api/duty-rosters/swap')) {
				const method = init?.method ?? 'GET';
				requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
				if (method === 'GET') {
					return Response.json({
						date: '2026-10-20',
						personId: 'person-1',
						days: [{ date: '2026-10-23', personId: state.fridayHolder ?? 'person-2', warnings: [] }]
					});
				}
				return reply(method);
			}
			if (url.includes('/api/duty-rosters/day')) return Response.json(null);
			if (url.includes('/api/duty-rosters')) {
				monthReads();
				return Response.json([dutyRoster(state.swaps)]);
			}
			return new Promise<Response>(() => {});
		});
		return { fetcher, requests, monthReads };
	}

	const cell = (date: string, holder: string) =>
		screen.findByRole('button', { name: new RegExp(`^Charge of Quarters, ${date}: ${holder}`), hidden: true });

	async function swapTuesdayWithFriday() {
		await fireEvent.click(await cell('Tue 20 Oct', 'SGT Smith, Alex'));
		await fireEvent.click(await screen.findByRole('button', { name: 'Swap with…' }));
		const dialog = await screen.findByRole('dialog', { name: /^Swap Charge of Quarters/ });
		await fireEvent.click(await within(dialog).findByRole('radio', { name: /^Fri 23 Oct/ }));
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Swap days' }));
		return dialog;
	}

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 16) });
		mockOrg = makeOrg();
		calendarStore.goToMonth(2026, 9);
		dailyAssignmentsStore.load(assignmentTypes, restored, 'org-1');
	});
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it.each(['person-2', 'person-3'])(
		'after Retry keeps the swap choice only for the original holder (now %s)',
		async (fridayHolder) => {
			const state = { swaps: [], fridayHolder: 'person-2' };
			const { fetcher, requests } = swapFetch(state, () => {
				state.fridayHolder = fridayHolder;
				return Response.json({}, { status: 409 });
			});
			let failed = false;
			vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
				if (!url.includes('/api/calendar-range')) return fetcher(url, init);
				if (!failed) {
					failed = true;
					return Promise.resolve(new Response(null, { status: 503 }));
				}
				return Promise.resolve(
					Response.json({
						rangeStart: '2026-10-01',
						rangeEnd: '2026-10-31',
						dailyAssignments: [restored[0], planned('new', '2026-10-23', fridayHolder)]
					})
				);
			});
			renderPage();
			const dialog = within(await swapTuesdayWithFriday());
			await fireEvent.click(await dialog.findByRole('button', { name: 'Retry assignments' }));
			const choice = await dialog.findByRole('radio', { name: /^Fri 23 Oct/ });
			expect(choice.getAttribute('aria-checked')).toBe(fridayHolder === 'person-2' ? 'true' : 'false');
			expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
		}
	);

	it('swaps two days through the store, shows the new holders and reads the roster again', async () => {
		const state = { swaps: [] as unknown[] };
		const { fetcher, requests, monthReads } = swapFetch(state, () => {
			state.swaps = [swapRecord];
			return Response.json({ saved: exchanged, assignmentTypeId: 'type-1', swap: swapRecord });
		});
		vi.stubGlobal('fetch', fetcher);
		renderPage();
		await waitFor(() => expect(monthReads).toHaveBeenCalledTimes(1));

		await swapTuesdayWithFriday();

		expect(await cell('Tue 20 Oct', 'CPT Taylor, Jamie')).toBeTruthy();
		expect(await cell('Fri 23 Oct', 'SGT Smith, Alex')).toBeTruthy();
		expect(requests.filter((request) => request.method === 'POST').map((request) => request.body)).toEqual([
			{
				today: '2026-10-16',
				days: [
					{ assignmentTypeId: 'type-1', date: '2026-10-20', was: 'person-1' },
					{ assignmentTypeId: 'type-1', date: '2026-10-23', was: 'person-2' }
				]
			}
		]);
		await waitFor(() => expect(monthReads).toHaveBeenCalledTimes(2));
		expect(
			await screen.findByRole('button', { name: /^Charge of Quarters, Tue 20 Oct:.*swapped with 23 Oct/, hidden: true })
		).toBeTruthy();
		expect(screen.queryByRole('dialog', { name: /^Swap Charge of Quarters/ })).toBeNull();
	});

	it('undoes a swap from the picker and shows the original holders', async () => {
		dailyAssignmentsStore.load(assignmentTypes, exchanged, 'org-1');
		const state = { swaps: [swapRecord] as unknown[] };
		const { fetcher, requests } = swapFetch(state, () => {
			state.swaps = [];
			return Response.json({ saved: restored, assignmentTypeId: 'type-1', swap: swapRecord });
		});
		vi.stubGlobal('fetch', fetcher);
		renderPage();

		await fireEvent.click(await cell('Tue 20 Oct', 'CPT Taylor, Jamie, swapped with 23 Oct'));
		await fireEvent.click(await screen.findByRole('button', { name: 'Undo swap' }));

		expect(await cell('Tue 20 Oct', 'SGT Smith, Alex')).toBeTruthy();
		expect(requests.find((request) => request.method === 'DELETE')?.body).toEqual({
			today: '2026-10-16',
			swapId: 'swap-1'
		});
	});
});

describe('planner visible-month loading', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 16) });
		mockOrg = makeOrg();
		calendarStore.goToMonth(2026, 8);
		dailyAssignmentsStore.load(assignmentTypes, [], 'org-1');
		groupCatalogSnapshots.load(
			[{ id: 'group-1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const }],
			'org-1'
		);
	});
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});
	const staleBootstrap = {
		orgId: 'org-1',
		calendar: {
			data: {
				personnel,
				rangeStart: '2026-11-01',
				rangeEnd: '2027-01-31',
				availabilityRange: { rangeStart: '2026-11-01', rangeEnd: '2027-01-31' }
			}
		}
	};
	const saved = {
		id: 'saved-september',
		date: '2026-09-22',
		assignmentTypeId: 'type-1',
		assigneeId: 'person-1'
	};
	function answer(url: string, dailyAssignments = [saved]) {
		const params = new URL(url, 'http://localhost').searchParams;
		const collections = params.get('collections')?.split(',') ?? [];
		return Response.json({
			rangeStart: params.get('rangeStart'),
			rangeEnd: params.get('rangeEnd'),
			...(collections.includes('availability') && { availabilityEntries: [] }),
			...(collections.includes('assignments') && { specialDays: [], dailyAssignments })
		});
	}
	it('reads the previous month for Copy beside the shown month, so edits wait only on the shown one', async () => {
		const reads: string[] = [];
		const held: Array<(value: Response) => void> = [];
		const batches: unknown[] = [];
		vi.stubGlobal(
			'fetch',
			routedFetch(async (url, init) => {
				if (url.includes('/daily-assignments/batch')) {
					batches.push(JSON.parse(String(init?.body)));
					return Response.json({ ok: true });
				}
				reads.push(url);
				if (!url.includes('rangeStart=2026-08-01')) return answer(url);
				return new Promise<Response>((resolve) => held.push(resolve));
			})
		);
		const { layOut } = stubToolbarWidths();
		renderPage(staleBootstrap);
		await layOut(4000);

		await screen.findByRole('button', { name: /^Charge of Quarters, Tue 22 Sept?: SGT Smith, Alex/ });
		await waitFor(() => expect(held).toHaveLength(1));
		expect(reads).toEqual([
			'/org/org-1/api/calendar-range?rangeStart=2026-09-01&rangeEnd=2026-09-30&collections=availability%2Cassignments',
			'/org/org-1/api/calendar-range?rangeStart=2026-08-01&rangeEnd=2026-08-31&collections=assignments'
		]);
		expect(screen.getAllByRole('button', { name: /^Assign Charge of Quarters/ }).length).toBeGreaterThan(0);

		const copy = within(screen.getByRole('toolbar', { name: 'Planner actions' })).getByRole('button', { name: 'Copy' });
		copy.focus();
		await fireEvent.keyDown(copy, { key: 'Enter' });
		await fireEvent.click(await screen.findByRole('menuitem', { name: 'Previous month…' }));
		const dialog = await screen.findByRole('dialog');
		expect(within(dialog).getByRole('button', { name: 'Copy 0 slots' })).toHaveProperty('disabled', true);

		await act(async () => {
			held[0](answer(reads[1], [{ ...saved, id: 'saved-august', date: '2026-08-15', assigneeId: 'person-2' }]));
		});

		const confirm = await within(dialog).findByRole('button', { name: 'Copy 1 slot' });
		await fireEvent.click(confirm);
		await waitFor(() => expect(batches).toHaveLength(1));
		expect(JSON.stringify(batches[0])).toContain('"2026-09-15"');
		expect(JSON.stringify(batches[0])).toContain('person-2');
	});
});
