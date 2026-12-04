// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import CalendarRoute from './calendarRoute.test.svelte';
import { createReadyAppShellRouteData } from '../../appShell.test-support';
import { calendarWorkspace } from '../calendarWorkspace.test-support';
import { createClientAccess } from '$lib/access/clientAccess';
import { calendarStore } from '$features/calendar';
import type { AssignmentType } from '$features/calendar/contracts';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
import { invalidateAll } from '$app/navigation';

vi.mock('$features/app-shell', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/app-shell')>()),
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), orgUrlSegment: 'org-1' })
}));

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn() }));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	Object.values(calendarWorkspaceLane).forEach((store) => store.unload());
});

const assignmentTypes: AssignmentType[] = [
	{
		id: 'type-1',
		name: 'Staff Duty',
		shortName: 'SD',
		assignTo: 'personnel',
		color: '#2563eb',
		poolRules: null,
		weekendMode: 'same',
		excusals: [],
		showOnCalendar: false,
		sortOrder: 0
	}
];
const personnel = [
	{
		id: 'person-1',
		firstName: 'Alex',
		lastName: 'Smith',
		rank: 'SGT',
		groupId: 'group-1',
		groupName: 'Alpha',
		clinicRole: '',
		mos: '11B'
	}
];

function answer(url: string) {
	const params = new URL(url, 'http://localhost').searchParams;
	const collections = params.get('collections')?.split(',') ?? [];
	return Response.json({
		rangeStart: params.get('rangeStart'),
		rangeEnd: params.get('rangeEnd'),
		...(collections.includes('availability') && { availabilityEntries: [] }),
		...(collections.includes('assignments') && {
			specialDays: [],
			dailyAssignments: [{ id: 'saved', date: '2026-09-22', assignmentTypeId: 'type-1', assigneeId: 'person-1' }]
		})
	});
}

it('loads the visible month for the shell Organization from a streamed, differently anchored bootstrap', async () => {
	calendarStore.goToMonth(2026, 8);
	const fetchRange = vi.fn(async (url: string) =>
		url.startsWith('/org/org-1/api/calendar-range?') ? answer(url) : new Response('', { status: 404 })
	);
	vi.stubGlobal('fetch', fetchRange);
	const workspace = calendarWorkspace(
		'org-1',
		{ personnel, assignmentTypes },
		{ rangeStart: '2026-11-01', rangeEnd: '2027-01-31' }
	);
	const data = {
		...createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' }),
		calendar: { data: Promise.resolve(workspace) }
	};
	render(CalendarRoute, { props: { data: data as never } });
	expect(await screen.findByRole('button', { name: /^Staff Duty, Tue 22 Sept?: SGT Smith, Alex/ })).toBeTruthy();
	await waitFor(() => expect(fetchRange).toHaveBeenCalledTimes(3));
	const reads = fetchRange.mock.calls.map(([url]) => url);
	expect(reads).toEqual(
		expect.arrayContaining([
			'/org/org-1/api/calendar-range?rangeStart=2026-09-01&rangeEnd=2026-09-30&collections=availability%2Cassignments',
			expect.stringMatching(/^\/org\/org-1\/api\/duty-rosters\?today=\d{4}-\d{2}-\d{2}&month=2026-09$/),
			'/org/org-1/api/calendar-range?rangeStart=2026-08-01&rangeEnd=2026-08-31&collections=assignments'
		])
	);
});

it('keeps the shown month on screen when the Calendar workspace refreshes, reading its days again once', async () => {
	calendarStore.goToMonth(2026, 8);
	const reads: string[] = [];
	const held: (() => void)[] = [];
	let hold = false;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			if (!url.startsWith('/org/org-1/api/calendar-range?')) return new Response('', { status: 404 });
			reads.push(url);
			return hold ? new Promise<Response>((resolve) => held.push(() => resolve(answer(url)))) : answer(url);
		})
	);
	const workspace = () =>
		Promise.resolve(
			calendarWorkspace('org-1', { personnel, assignmentTypes }, { rangeStart: '2026-11-01', rangeEnd: '2027-01-31' })
		);
	const shell = createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' });
	const view = render(CalendarRoute, { props: { data: { ...shell, calendar: { data: workspace() } } as never } });
	const saved = await screen.findByRole('button', { name: /^Staff Duty, Tue 22 Sept?: SGT Smith, Alex/ });
	await waitFor(() => expect(reads).toHaveLength(2));
	reads.length = 0;
	hold = true;

	await view.rerender({ data: { ...shell, calendar: { data: workspace() } } as never });

	await waitFor(() => expect(reads.length).toBeGreaterThan(0));
	expect(saved.isConnected).toBe(true);
	expect(screen.getByRole('table', { name: /duty assignments/ }).getAttribute('aria-busy')).toBe('false');
	await waitFor(() => expect(reads).toHaveLength(2));
	expect(reads).toEqual(
		expect.arrayContaining([
			'/org/org-1/api/calendar-range?rangeStart=2026-09-01&rangeEnd=2026-09-30&collections=availability%2Cassignments',
			'/org/org-1/api/calendar-range?rangeStart=2026-08-01&rangeEnd=2026-08-31&collections=assignments'
		])
	);
	held.forEach((release) => release());
});

it('keeps the shown month and offers a refresh retry when reading its days again fails', async () => {
	calendarStore.goToMonth(2026, 8);
	let failReads = false;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			if (!url.startsWith('/org/org-1/api/calendar-range?')) return new Response('', { status: 404 });
			return failReads ? new Response('', { status: 500 }) : answer(url);
		})
	);
	const workspace = () =>
		Promise.resolve(
			calendarWorkspace('org-1', { personnel, assignmentTypes }, { rangeStart: '2026-11-01', rangeEnd: '2027-01-31' })
		);
	const shell = createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' });
	const view = render(CalendarRoute, { props: { data: { ...shell, calendar: { data: workspace() } } as never } });
	const saved = await screen.findByRole('button', { name: /^Staff Duty, Tue 22 Sept?: SGT Smith, Alex/ });
	failReads = true;

	await view.rerender({ data: { ...shell, calendar: { data: workspace() } } as never });

	const retry = await screen.findByRole('button', { name: 'Retry Calendar' });
	vi.mocked(invalidateAll).mockClear();
	await fireEvent.click(retry);
	expect(invalidateAll).toHaveBeenCalledTimes(1);
	expect(saved.isConnected).toBe(true);
});

it('leaves a rejected streamed workspace to the Calendar layout load error', async () => {
	const rejected = Promise.reject(new Error('availability failed'));
	rejected.catch(() => {});
	const data = {
		...createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' }),
		calendar: { data: rejected }
	};

	render(CalendarRoute, { props: { data: data as never } });

	expect((await screen.findByRole('alert')).textContent).toContain('Unable to load Calendar');
	expect(screen.queryByText('Loading assignment planner...')).toBeNull();
});
