// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import Layout from './+layout.svelte';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
import {
	calendarAvailabilitySource,
	calendarAssignmentsSource,
	type CalendarRangeData,
	type CalendarWorkspaceResult
} from '$features/calendar';

vi.mock('$app/state', () => ({
	page: { data: { shell: { org: { id: 'org-1', name: 'Alpha Company', urlSegment: 'alpha' } } } }
}));

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

function range(month: '10' | '12'): Required<Omit<CalendarRangeData, 'projection'>> {
	const date = `2026-${month}-15`;
	return {
		rangeStart: `2026-${month}-01`,
		rangeEnd: `2026-${month}-31`,
		availabilityEntries: [
			{ id: `availability-${month}`, personnelId: 'p1', statusTypeId: 'leave', startDate: date, endDate: date }
		],
		specialDays: [{ id: `closure-${month}`, name: 'Unit closure', date, type: 'org-closure' }],
		dailyAssignments: [{ id: `assignment-${month}`, date, assignmentTypeId: 'cq', assigneeId: 'p1' }]
	};
}

function workspace() {
	const availability = deferred<Required<CalendarRangeData>['availabilityEntries']>();
	const specialDays = deferred<Required<CalendarRangeData>['specialDays']>();
	const assignments = deferred<{ types: []; assignments: Required<CalendarRangeData>['dailyAssignments'] }>();
	const value: CalendarWorkspaceResult = {
		laneKey: 'calendar',
		data: {
			rangeStart: '2026-10-01',
			rangeEnd: '2026-10-31',
			availabilityRange: { rangeStart: '2026-10-01', rangeEnd: '2026-10-31' },
			specialDaysRange: { rangeStart: '2026-10-01', rangeEnd: '2026-10-31' },
			personnel: [],
			groups: [],
			statusTypes: [],
			pinnedGroups: [],
			assignmentTypes: [],
			activeOnboardingPersonnelIds: [],
			lossWarningWindowDays: 180,
			availabilityEntries: availability.promise,
			specialDays: specialDays.promise,
			dailyAssignments: []
		},
		hydration: {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel', items: [] },
			groups: { snapshotKey: 'groups', items: [] },
			statusTypes: { snapshotKey: 'statuses', items: [] },
			pinnedGroups: { snapshotKey: 'pins', items: [] },
			availabilityEntries: {
				snapshotKey: 'october-availability',
				items: availability.promise,
				range: { rangeStart: '2026-10-01', rangeEnd: '2026-10-31' }
			},
			specialDays: {
				snapshotKey: 'october-closures',
				items: specialDays.promise,
				range: { rangeStart: '2026-10-01', rangeEnd: '2026-10-31' }
			},
			calendarAssignments: {
				snapshotKey: 'october-assignments',
				range: { rangeStart: '2026-10-01', rangeEnd: '2026-10-31' },
				items: assignments.promise
			}
		}
	};
	return {
		value,
		resolve() {
			const october = range('10');
			availability.resolve(october.availabilityEntries);
			specialDays.resolve(october.specialDays);
			assignments.resolve({ types: [], assignments: october.dailyAssignments });
		}
	};
}

afterEach(() => {
	cleanup();
	Object.values(calendarWorkspaceLane).forEach((store) => store.unload());
	vi.unstubAllGlobals();
});

it('does not reopen a denied workspace when its abandoned bootstrap streams resolve', async () => {
	const bootstrap = workspace();
	const children = createRawSnippet(() => ({ render: () => '<section>Calendar workspace</section>' }));
	const { rerender } = render(Layout, {
		props: { children, data: { calendar: { data: Promise.resolve(bootstrap.value) } } }
	});
	await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
	await rerender({
		children,
		data: { calendar: { data: Promise.resolve({ laneKey: 'calendar', access: 'restricted' }) } }
	});
	await waitFor(() => expect(screen.getByRole('heading', { name: 'Access Restricted' })).toBeTruthy());
	bootstrap.resolve();
	await Promise.all([
		bootstrap.value.hydration.availabilityEntries.items,
		bootstrap.value.hydration.specialDays.items,
		bootstrap.value.hydration.calendarAssignments.items
	]);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(screen.queryByText('Calendar workspace')).toBeNull();
	expect(calendarAvailabilitySource.items).toEqual([]);
	expect(calendarAssignmentsSource.assignments).toEqual([]);
});

const draftChild = () => createRawSnippet(() => ({ render: () => '<input aria-label="Unsaved notes" />' }));
const draft = () => screen.getByLabelText('Unsaved notes') as HTMLInputElement;
const shellFor = (orgId: string, role = 'member') => ({
	org: { id: orgId },
	user: { id: 'user-1' },
	member: { role, capabilityMap: {}, scopeSet: { kind: 'organization' } }
});

async function typedDraft(shell = shellFor('org-1')) {
	const first = workspace();
	first.resolve();
	const children = draftChild();
	const view = render(Layout, {
		props: { children, data: { shell, calendar: { data: Promise.resolve(first.value) } } }
	});
	await waitFor(() => expect(draft()).toBeTruthy());
	await fireEvent.input(draft(), { target: { value: 'Keep this draft' } });
	return { children, ...view };
}

it.each([
	['Organization', shellFor('org-2')],
	['access', shellFor('org-1', 'admin')]
])('removes the child workspace at once when the %s changes, until the new one settles', async (_name, shell) => {
	const { children, rerender } = await typedDraft();
	const next = workspace();
	await rerender({ children, data: { shell, calendar: { data: Promise.resolve(next.value) } } });
	expect(screen.queryByLabelText('Unsaved notes')).toBeNull();
	expect(screen.getByRole('status')).toBeTruthy();
	next.resolve();
	await waitFor(() => expect(draft().value).toBe(''));
});

it('never shows a refresh of the previous Organization that settles after the switch', async () => {
	const { children, rerender } = await typedDraft();
	const lateRefresh = workspace();
	await rerender({
		children,
		data: { shell: shellFor('org-1'), calendar: { data: Promise.resolve(lateRefresh.value) } }
	});
	const pendingSwitch = deferred<CalendarWorkspaceResult>();
	await rerender({ children, data: { shell: shellFor('org-2'), calendar: { data: pendingSwitch.promise } } });
	lateRefresh.resolve();
	await Promise.all([
		lateRefresh.value.hydration.availabilityEntries.items,
		lateRefresh.value.hydration.specialDays.items,
		lateRefresh.value.hydration.calendarAssignments.items
	]);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(screen.queryByLabelText('Unsaved notes')).toBeNull();
	expect(screen.getByRole('status')).toBeTruthy();
});

it('replaces the child workspace when a refresh comes back access restricted', async () => {
	const { children, rerender } = await typedDraft();
	await rerender({
		children,
		data: {
			shell: shellFor('org-1'),
			calendar: { data: Promise.resolve({ laneKey: 'calendar', access: 'restricted' }) }
		}
	});
	await waitFor(() => expect(screen.getByRole('heading', { name: 'Access Restricted' })).toBeTruthy());
	expect(screen.queryByLabelText('Unsaved notes')).toBeNull();
	expect(calendarAvailabilitySource.items).toEqual([]);
});
