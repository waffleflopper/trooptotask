// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import CalendarRoute from './calendarRoute.test.svelte';
import { createReadyAppShellRouteData } from '../../appShell.test-support';
import { calendarWorkspace } from '../calendarWorkspace.test-support';
import { createClientAccess } from '$lib/access/clientAccess';
import { calendarStore } from '$features/calendar';
import type { AssignmentType } from '$features/calendar/contracts';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';

vi.mock('$features/app-shell', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/app-shell')>()),
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), orgUrlSegment: 'org-1' })
}));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	Object.values(calendarWorkspaceLane).forEach((store) => store.unload());
});

it('loads the visible month for the shell Organization from a streamed, differently anchored bootstrap', async () => {
	calendarStore.goToMonth(2026, 8);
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
	const fetchRange = vi.fn(async (url: string) => {
		if (!url.startsWith('/org/org-1/api/calendar-range?')) return new Response('', { status: 404 });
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
	});
	vi.stubGlobal('fetch', fetchRange);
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
	expect(reads[0]).toBe(
		'/org/org-1/api/calendar-range?rangeStart=2026-09-01&rangeEnd=2026-09-30&collections=availability%2Cassignments'
	);
	expect(reads.slice(1)).toEqual(
		expect.arrayContaining([
			expect.stringMatching(/^\/org\/org-1\/api\/duty-rosters\?today=\d{4}-\d{2}-\d{2}&month=2026-09$/),
			'/org/org-1/api/calendar-range?rangeStart=2026-08-01&rangeEnd=2026-08-31&collections=assignments'
		])
	);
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
