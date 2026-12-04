// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import CalendarRoute from './calendarRoute.test.svelte';
import { createReadyAppShellRouteData } from '../../appShell.test-support';
import { calendarWorkspace } from '../calendarWorkspace.test-support';
import { createClientAccess } from '$lib/access/clientAccess';
import { endOrganizationLifetime } from '$lib/stores/core';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import type { StatusType } from '$features/calendar/contracts';
import {
	go,
	historyEntry,
	page,
	resetHistory
} from '$lib/components/patterns/import-flow/importFlowHistory.test-support.svelte';

vi.mock('$features/app-shell', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/app-shell')>()),
	getAppShellContext: () => ({ ...createClientAccess({ membershipRole: 'owner' }), orgUrlSegment: 'org-1' })
}));
vi.mock('$app/state', async () => ({
	page: (await import('$lib/components/patterns/import-flow/importFlowHistory.test-support.svelte')).page
}));
vi.mock('$app/navigation', async () => ({
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn(),
	invalidate: vi.fn(),
	invalidateAll: vi.fn(),
	goto: (await import('$lib/components/patterns/import-flow/importFlowHistory.test-support.svelte')).goto
}));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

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
const october20 = '/org/org-1/api/calendar-range?rangeStart=2026-10-20&rangeEnd=2026-10-20&collections=availability';

let reads: string[];
let held: ((entryId: string) => void)[];
let hold: boolean;

beforeEach(() => {
	resetHistory();
	Object.assign(page, { data: { ownsWorkspaceLoading: true } });
	vi.spyOn(window.history, 'go').mockImplementation((delta = 0) => go(delta));
	vi.spyOn(window.history, 'back').mockImplementation(() => go(-1));
	vi.spyOn(window.history, 'state', 'get').mockImplementation(historyEntry);
	reads = [];
	held = [];
	hold = false;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			if (!url.startsWith('/org/org-1/api/calendar-range?')) return new Response('', { status: 404 });
			reads.push(url);
			const answer = (entryId: string) =>
				Response.json({
					rangeStart: '2026-10-20',
					rangeEnd: '2026-10-20',
					availabilityEntries: [
						{
							id: entryId,
							personnelId: 'person-1',
							statusTypeId: 'leave',
							startDate: '2026-10-19',
							endDate: '2026-10-21',
							note: null
						}
					]
				});
			return hold
				? new Promise<Response>((resolve) => held.push((entryId) => resolve(answer(entryId))))
				: answer('saved-leave');
		})
	);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Object.values(calendarWorkspaceLane).forEach((store) => store.unload());
});

const workspace = () => Promise.resolve(calendarWorkspace('org-1', { personnel: [alex], statusTypes: [leave] }));
const shell = createReadyAppShellRouteData({ orgId: 'org-1', orgName: 'Test Unit' });

function renderImport() {
	const view = render(CalendarRoute, { props: { data: { ...shell, calendar: { data: workspace() } } as never } });
	return {
		refresh: () => view.rerender({ data: { ...shell, calendar: { data: workspace() } } as never })
	};
}

function currentStep(): number {
	return [...document.querySelectorAll('ol[aria-label] > li')].findIndex((item) => item.hasAttribute('aria-current'));
}

async function checkRows() {
	await waitFor(() => expect(document.querySelector('[data-slot="dropzone"]')).not.toBeNull());
	const zone = document.querySelector<HTMLElement>('[data-slot="dropzone"]')!;
	const csv = ['Rank,Last name,First name,From,To,Status', 'SGT,Smith,Alex,2026-10-20,2026-10-20,Leave'].join('\n');
	await fireEvent.drop(zone, { dataTransfer: { files: [new File([csv], 'statuses.csv')], types: ['Files'] } });
	await waitFor(() => expect(currentStep()).toBe(1));
	await fireEvent.click(screen.getByRole('button', { name: /^Review/ }));
}

it('reaches Review when the workspace refreshes while it reads the dates the file names', async () => {
	const calendar = renderImport();
	hold = true;
	await checkRows();
	await waitFor(() => expect(reads).toEqual([october20]));

	await calendar.refresh();
	hold = false;
	held.splice(0).forEach((answer) => answer('saved-leave'));

	await waitFor(() => expect(currentStep()).toBe(2));
	expect(availabilityStore.items.map(({ id }) => id)).toContain('saved-leave');
});

it('holds the dates it read, so a Calendar need over them reads nothing more', async () => {
	const data = { ...shell, calendar: { data: workspace() } };
	const view = render(CalendarRoute, { props: { data: data as never } });
	await checkRows();
	await waitFor(() => expect(currentStep()).toBe(2));
	expect(reads).toEqual([october20]);

	await view.rerender({
		data: data as never,
		need: { availability: { rangeStart: '2026-10-20', rangeEnd: '2026-10-20' } }
	});
	await new Promise((resolve) => setTimeout(resolve, 0));

	expect(screen.getByTestId('calendar-need').textContent).toBe('ready');
	expect(reads).toEqual([october20]);
});

it('applies nothing when the user leaves the Organization before the read answers', async () => {
	renderImport();
	hold = true;
	await checkRows();
	await waitFor(() => expect(reads).toEqual([october20]));

	endOrganizationLifetime();
	held.splice(0).forEach((answer) => answer('org-1-late'));
	await new Promise((resolve) => setTimeout(resolve, 0));

	expect(availabilityStore.items.map(({ id }) => id)).not.toContain('org-1-late');
	expect(currentStep()).toBe(1);
});
