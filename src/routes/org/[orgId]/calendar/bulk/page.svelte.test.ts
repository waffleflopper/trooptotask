// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import CalendarRoute from './calendarRoute.test.svelte';
import { createReadyAppShellRouteData } from '../../appShell.test-support';
import { calendarWorkspace } from '../calendarWorkspace.test-support';
import { createClientAccess } from '$lib/access/clientAccess';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
import type { StatusType } from '$features/calendar/contracts';

vi.mock('$features/app-shell', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/app-shell')>()),
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), orgUrlSegment: 'friendly-unit' })
}));

vi.mock('$app/state', () => ({
	page: {
		url: new URL('http://localhost/org/friendly-unit/calendar/bulk?tab=remove'),
		route: { id: '/org/[orgId]/calendar/bulk' },
		data: {}
	}
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	invalidate: vi.fn(),
	invalidateAll: vi.fn(),
	afterNavigate: vi.fn()
}));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	Object.values(calendarWorkspaceLane).forEach((store) => store.unload());
});

it('reviews a whole saved overlap through the shell Organization when the route uses an alias', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(2026, 0, 15, 12));
	const orgId = 'd9b34493-79a0-4284-985d-b54903409955';
	const statusTypes: StatusType[] = [
		{
			id: 'training',
			name: 'Training',
			color: '#2563eb',
			textColor: '#ffffff',
			shortLabel: null,
			rosterEffect: 'A',
			sortOrder: 0,
			archivedAt: null
		}
	];
	const fetchRange = vi.fn(async (url: string) => {
		if (url !== `/org/${orgId}/api/calendar-range?rangeStart=2026-01-15&rangeEnd=2026-01-15&collections=availability`) {
			return new Response('', { status: 404 });
		}
		return Response.json({
			rangeStart: '2026-01-15',
			rangeEnd: '2026-01-15',
			availabilityEntries: [
				{
					id: 'saved-training',
					personnelId: 'person-1',
					statusTypeId: 'training',
					startDate: '2026-01-14',
					endDate: '2026-01-16',
					note: 'Known overlap'
				}
			],
			specialDays: [],
			dailyAssignments: []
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
	const data = {
		...createReadyAppShellRouteData({ orgId, orgUrlSegment: 'friendly-unit', orgName: 'Test Unit' }),
		calendar: { data: Promise.resolve(calendarWorkspace(orgId, { personnel, statusTypes })) }
	};
	render(CalendarRoute, { props: { data: data as never } });

	await fireEvent.click(await screen.findByRole('checkbox', { name: 'Select SGT Smith, Alex' }));
	await fireEvent.click(screen.getByRole('button', { name: 'Review Matching Entries' }));

	expect(fetchRange).toHaveBeenCalledWith(
		'/org/d9b34493-79a0-4284-985d-b54903409955/api/calendar-range?rangeStart=2026-01-15&rangeEnd=2026-01-15&collections=availability'
	);
	expect(await screen.findByRole('heading', { name: /partial overlap.*removed entirely/i })).toBeTruthy();
	expect(screen.getByText('SGT Smith, Alex')).toBeTruthy();
	expect(screen.getByText(/Jan 14, 2026.*Jan 16, 2026/)).toBeTruthy();
	expect(screen.getByRole('button', { name: 'Confirm Removal' })).toBeTruthy();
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
	expect(screen.queryByText('Loading bulk status operations...')).toBeNull();
});
