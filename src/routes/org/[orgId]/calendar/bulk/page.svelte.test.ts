// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import CalendarRoute from './calendarRoute.test.svelte';
import { createReadyAppShellRouteData } from '../../appShell.test-support';
import { calendarWorkspace } from '../calendarWorkspace.test-support';
import { createClientAccess } from '$lib/access/clientAccess';
import { invalidateAll } from '$app/navigation';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
import type { StatusType } from '$features/calendar/contracts';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { endOrganizationLifetime } from '$lib/stores/core';

vi.mock('$features/app-shell', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/app-shell')>()),
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), orgUrlSegment: 'friendly-unit' })
}));

const { page } = vi.hoisted(() => ({
	page: {
		url: new URL('http://localhost/org/friendly-unit/calendar/bulk?tab=remove'),
		route: { id: '/org/[orgId]/calendar/bulk' },
		data: {}
	}
}));

vi.mock('$app/state', () => ({ page }));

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
	page.url = new URL('http://localhost/org/friendly-unit/calendar/bulk?tab=remove');
});

const alex = {
	id: 'person-1',
	firstName: 'Alex',
	lastName: 'Smith',
	rank: 'SGT',
	groupId: 'group-1',
	groupName: 'Alpha',
	clinicRole: '',
	mos: '11B'
};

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

it('keeps Add usable when the Calendar workspace refreshes while it shows dates past the workspace, reading them again once', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(2026, 9, 20, 12));
	page.url = new URL('http://localhost/org/org-1/calendar/bulk?tab=add');
	const statusTypes: StatusType[] = [
		{
			id: 'leave',
			name: 'Leave',
			color: '#166534',
			textColor: '#ffffff',
			shortLabel: null,
			rosterEffect: 'A',
			sortOrder: 0,
			archivedAt: null
		}
	];
	const reads: string[] = [];
	const held: (() => void)[] = [];
	let hold = false;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			if (!url.startsWith('/org/org-1/api/calendar-range?')) return new Response('', { status: 404 });
			reads.push(url);
			const answer = Response.json({ rangeStart: '2026-10-20', rangeEnd: '2026-10-20', availabilityEntries: [] });
			return hold ? new Promise<Response>((resolve) => held.push(() => resolve(answer))) : answer;
		})
	);
	const workspace = () => Promise.resolve(calendarWorkspace('org-1', { personnel: [alex], statusTypes }));
	const shell = createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' });
	const view = render(CalendarRoute, { props: { data: { ...shell, calendar: { data: workspace() } } as never } });
	await fireEvent.click(await screen.findByRole('checkbox', { name: 'Select SGT Smith, Alex' }));
	const summary = screen.getByRole('region', { name: 'Bulk add summary' });
	const add = () => within(summary).getByRole<HTMLButtonElement>('button', { name: /^Add to/ });
	await waitFor(() => expect(add().disabled).toBe(false));
	expect(reads).toEqual([
		'/org/org-1/api/calendar-range?rangeStart=2026-10-20&rangeEnd=2026-10-20&collections=availability'
	]);
	reads.length = 0;
	hold = true;

	await view.rerender({ data: { ...shell, calendar: { data: workspace() } } as never });

	await waitFor(() => expect(reads.length).toBeGreaterThan(0));
	expect(add().disabled).toBe(false);
	expect(within(summary).queryByRole('status')).toBeNull();
	expect(reads).toEqual([
		'/org/org-1/api/calendar-range?rangeStart=2026-10-20&rangeEnd=2026-10-20&collections=availability'
	]);
	held.forEach((release) => release());
});

it('offers a refresh retry when reading the dates Add shows past the workspace again fails', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(2026, 9, 20, 12));
	page.url = new URL('http://localhost/org/org-1/calendar/bulk?tab=add');
	const statusTypes: StatusType[] = [
		{
			id: 'leave',
			name: 'Leave',
			color: '#166534',
			textColor: '#ffffff',
			shortLabel: null,
			rosterEffect: 'A',
			sortOrder: 0,
			archivedAt: null
		}
	];
	let failReads = false;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			if (!url.startsWith('/org/org-1/api/calendar-range?') || failReads) return new Response('', { status: 500 });
			return Response.json({ rangeStart: '2026-10-20', rangeEnd: '2026-10-20', availabilityEntries: [] });
		})
	);
	const workspace = () => Promise.resolve(calendarWorkspace('org-1', { personnel: [alex], statusTypes }));
	const shell = createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' });
	const view = render(CalendarRoute, { props: { data: { ...shell, calendar: { data: workspace() } } as never } });
	await fireEvent.click(await screen.findByRole('checkbox', { name: 'Select SGT Smith, Alex' }));
	const summary = screen.getByRole('region', { name: 'Bulk add summary' });
	await waitFor(() =>
		expect(within(summary).getByRole<HTMLButtonElement>('button', { name: /^Add to/ }).disabled).toBe(false)
	);
	failReads = true;

	await view.rerender({ data: { ...shell, calendar: { data: workspace() } } as never });

	const retry = await screen.findByRole('button', { name: 'Retry Calendar' });
	vi.mocked(invalidateAll).mockClear();
	await fireEvent.click(retry);
	expect(invalidateAll).toHaveBeenCalledTimes(1);
});

describe('Remove past the workspace', () => {
	const leave: StatusType = {
		id: 'leave',
		name: 'Leave',
		color: '#166534',
		textColor: '#ffffff',
		shortLabel: null,
		rosterEffect: 'A',
		sortOrder: 0,
		archivedAt: null
	};
	const onLeave = (id: string) => ({
		id,
		personnelId: 'person-1',
		statusTypeId: 'leave',
		startDate: '2026-10-20',
		endDate: '2026-10-20',
		note: null
	});
	const october20 = '/org/org-1/api/calendar-range?rangeStart=2026-10-20&rangeEnd=2026-10-20&collections=availability';

	let reads: string[];
	let held: ((entryId: string) => void)[];
	let hold: boolean;

	function renderRemove() {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(2026, 9, 20, 12));
		reads = [];
		held = [];
		hold = false;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (!url.startsWith('/org/org-1/api/calendar-range?')) return new Response('', { status: 404 });
				reads.push(url);
				const answer = (entryId: string) =>
					Response.json({ rangeStart: '2026-10-20', rangeEnd: '2026-10-20', availabilityEntries: [onLeave(entryId)] });
				return hold
					? new Promise<Response>((resolve) => held.push((entryId) => resolve(answer(entryId))))
					: answer('saved-leave');
			})
		);
		const workspace = () => Promise.resolve(calendarWorkspace('org-1', { personnel: [alex], statusTypes: [leave] }));
		const shell = createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' });
		const view = render(CalendarRoute, { props: { data: { ...shell, calendar: { data: workspace() } } as never } });
		return {
			refresh: () => view.rerender({ data: { ...shell, calendar: { data: workspace() } } as never })
		};
	}

	async function findMatches() {
		await fireEvent.click(await screen.findByRole('checkbox', { name: 'Select SGT Smith, Alex' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Review Matching Entries' }));
	}

	it('still finds the matches when the workspace refreshes while it reads their dates', async () => {
		const calendar = renderRemove();
		hold = true;
		await findMatches();
		await waitFor(() => expect(reads).toEqual([october20]));

		await calendar.refresh();
		hold = false;
		held.splice(0).forEach((answer) => answer('saved-leave'));

		expect(await screen.findByRole('button', { name: 'Confirm Removal' })).toBeTruthy();
		expect(availabilityStore.items.map(({ id }) => id)).toContain('saved-leave');
	});

	it('holds the dates it read, so Add over the same dates reads nothing more', async () => {
		renderRemove();
		await findMatches();
		await screen.findByRole('button', { name: 'Confirm Removal' });
		expect(reads).toEqual([october20]);

		await fireEvent.click(screen.getByRole('radio', { name: 'Add' }));
		const alreadyOnLeave = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Select SGT Smith, Alex' });
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(alreadyOnLeave.disabled).toBe(true);
		expect(reads).toEqual([october20]);
	});

	it('applies nothing when the user leaves the Organization before the read answers', async () => {
		renderRemove();
		hold = true;
		await findMatches();
		await waitFor(() => expect(reads).toEqual([october20]));

		endOrganizationLifetime();
		held.splice(0).forEach((answer) => answer('org-1-late'));
		await waitFor(() => expect(screen.queryByText('Loading entries...')).toBeNull());

		expect(availabilityStore.items.map(({ id }) => id)).not.toContain('org-1-late');
		expect(screen.queryByRole('button', { name: 'Confirm Removal' })).toBeNull();
	});
});
