// @vitest-environment happy-dom
// Evaluator only. Behavior the historical tests of 532f8616f left out. Every test drives the real
// CalendarRangeCoordinator, LaneWorkspace and Calendar stores, and holds each read until the test answers it.
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	CalendarRangeCoordinator,
	type CalendarRangeNeed
} from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { dailyAssignmentsStore } from '$features/calendar/stores/dailyAssignments.svelte';
import { LaneWorkspace, type LaneWorkspaceOptions } from '$lib/utils/laneWorkspace.svelte';
import { createCapabilityMap, type CapabilityLevel } from '$lib/access/memberAccessShape';
import { endOrganizationLifetime } from '$lib/stores/core';
import { confirmedChangesSentNow } from '$lib/test-support/confirmedChangeCookies';
import type {
	CalendarAssignmentsHydrationItems,
	CalendarBootstrap,
	CalendarRangeData,
	CalendarWorkspaceResult
} from '$features/calendar/calendar.types';
import type { CalendarCoverage, CalendarRangeRequest } from '$features/calendar/utils/calendarRange';
import type { AvailabilityEntry, DailyAssignment, SpecialDay } from '$features/calendar/contracts';

type Range = { rangeStart: string; rangeEnd: string };

const spring = { rangeStart: '2026-03-01', rangeEnd: '2026-04-30' };
const april = { rangeStart: '2026-04-01', rangeEnd: '2026-04-30' };
const may = { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' };
const june = { rangeStart: '2026-06-01', rangeEnd: '2026-06-30' };
const refreshed = { rangeStart: '2026-03-01', rangeEnd: '2026-05-31' };
const both = (range: Range) => ({ availability: range, assignments: range });

const duty = (id: string, date: string, assigneeId = 'p-1'): DailyAssignment => ({
	id,
	date,
	assignmentTypeId: 'duty',
	assigneeId
});
const away = (id: string, date: string): AvailabilityEntry => ({
	id,
	personnelId: 'p-1',
	statusTypeId: 'leave',
	startDate: date,
	endDate: date
});

function calendarWorkspace(
	orgId: string,
	carried: Range,
	assignments: DailyAssignment[] = [],
	availability: AvailabilityEntry[] = []
): CalendarWorkspaceResult {
	const key = crypto.randomUUID();
	return {
		laneKey: 'calendar',
		data: { ...carried, availabilityRange: carried } as CalendarBootstrap,
		hydration: {
			orgId,
			confirmedChangesByTab: confirmedChangesSentNow(),
			personnel: { snapshotKey: key, items: [] },
			groups: { snapshotKey: key, items: [] },
			statusTypes: { snapshotKey: key, items: [] },
			pinnedGroups: { snapshotKey: key, items: [] },
			availabilityEntries: { snapshotKey: key, items: availability, range: carried },
			specialDays: { snapshotKey: key, items: [], range: carried },
			calendarAssignments: { snapshotKey: key, items: { types: [], assignments }, range: carried }
		}
	};
}

function streamedCalendarWorkspace(
	orgId: string,
	carried: Range,
	assignments: DailyAssignment[],
	availability: AvailabilityEntry[] = []
) {
	const workspace = calendarWorkspace(orgId, carried, [], availability);
	const assignmentRows = Promise.withResolvers<CalendarAssignmentsHydrationItems>();
	const specialDayRows = Promise.withResolvers<SpecialDay[]>();
	workspace.hydration.calendarAssignments = {
		...workspace.hydration.calendarAssignments,
		items: assignmentRows.promise
	};
	workspace.hydration.specialDays = { ...workspace.hydration.specialDays, items: specialDayRows.promise };
	return {
		workspace,
		landAssignments: () => assignmentRows.resolve({ types: [], assignments }),
		landSpecialDays: () => specialDayRows.resolve([])
	};
}

function answerTo(read: CalendarRangeRequest, overrides: Partial<CalendarRangeData> = {}): CalendarRangeData {
	return {
		rangeStart: read.rangeStart,
		rangeEnd: read.rangeEnd,
		...(read.collections.includes('availability') && { availabilityEntries: [] }),
		...(read.collections.includes('assignments') && { specialDays: [], dailyAssignments: [] }),
		...overrides
	};
}

interface HeldRead {
	orgId: string;
	read: CalendarRangeRequest;
	answered: boolean;
	answer(overrides?: Partial<CalendarRangeData>): void;
}

let reads: HeldRead[];
let shell: {
	org: { id: string };
	member: { role: string; capabilityMap: ReturnType<typeof createCapabilityMap>; scopeSet: null };
};
let source: ReturnType<LaneWorkspaceOptions<CalendarWorkspaceResult>['source']>;
let range: CalendarRangeCoordinator;
const unmounts: (() => void)[] = [];

const loadRange = vi.fn(
	(orgId: string, read: CalendarRangeRequest) =>
		new Promise<CalendarRangeData>((resolve) => {
			const held: HeldRead = {
				orgId,
				read,
				answered: false,
				answer: (overrides) => {
					held.answered = true;
					resolve(answerTo(read, overrides));
				}
			};
			reads.push(held);
		})
);
const settle = async () => {
	for (let i = 0; i < 5; i += 1) await Promise.resolve();
	flushSync();
};
const unanswered = () => reads.filter((held) => !held.answered);

function mountCalendar() {
	const state = $state({ source, shell });
	const harness = {
		show(next: typeof source) {
			state.source = next;
			flushSync();
		},
		signIn(orgId: string, calendar: CapabilityLevel = 'view') {
			state.shell = {
				org: { id: orgId },
				member: { role: 'member', capabilityMap: createCapabilityMap(calendar), scopeSet: null }
			};
			flushSync();
		}
	};
	const leave = $effect.root(() => {
		const workspace = new LaneWorkspace<CalendarWorkspaceResult>({
			source: () => state.source,
			shell: () => state.shell,
			lane: calendarWorkspaceLane
		});
		range = new CalendarRangeCoordinator({ workspace, shell: () => state.shell, loadRange });
	});
	unmounts.push(leave);
	flushSync();
	return Object.assign(harness, { leave });
}

function mountNeed(coverage: () => CalendarCoverage | null) {
	let need!: CalendarRangeNeed;
	const unmount = $effect.root(() => {
		need = range.need(coverage);
	});
	unmounts.push(unmount);
	flushSync();
	return Object.assign(need, { unmount });
}

const assignmentIds = () => dailyAssignmentsStore.assignments.map(({ id }) => id).sort();
const availabilityIds = () => availabilityStore.items.map(({ id }) => id).sort();

beforeEach(() => {
	endOrganizationLifetime();
	for (const store of Object.values(calendarWorkspaceLane)) store.unload();
	loadRange.mockClear();
	reads = [];
	shell = {
		org: { id: 'org-1' },
		member: { role: 'member', capabilityMap: createCapabilityMap('view'), scopeSet: null }
	};
	source = calendarWorkspace('org-1', spring);
});

afterEach(() => {
	while (unmounts.length) unmounts.pop()?.();
});

describe('calendar refresh race', () => {
	it('keeps Availability and Assignments on the same refreshed snapshot when an older read answers mid-refresh', async () => {
		const calendar = mountCalendar();
		mountNeed(() => both(may));
		await settle();
		const older = reads[0];

		const refresh = streamedCalendarWorkspace(
			'org-1',
			refreshed,
			[duty('duty-fresh', '2026-05-04')],
			[away('leave-fresh', '2026-05-04')]
		);
		calendar.show(refresh.workspace);
		refresh.landAssignments();
		await settle();
		older.answer({
			dailyAssignments: [duty('duty-stale', '2026-05-04')],
			availabilityEntries: [away('leave-stale', '2026-05-04')]
		});
		await settle();
		refresh.landSpecialDays();
		await settle();

		expect(assignmentIds()).toEqual(['duty-fresh']);
		expect(availabilityIds()).toEqual(['leave-fresh']);
	});

	it('re-reads a pending reread after the refresh begins and settles on the fresh answer', async () => {
		const calendar = mountCalendar();
		const pending = range.reread({ assignments: april });
		await settle();
		const older = reads[0];

		const refresh = streamedCalendarWorkspace('org-1', refreshed, [duty('fresh', '2026-04-04')]);
		calendar.show(refresh.workspace);
		refresh.landAssignments();
		await settle();
		older.answer({ dailyAssignments: [duty('stale', '2026-04-04')] });
		await settle();

		expect(assignmentIds()).toEqual(['fresh']);

		refresh.landSpecialDays();
		await settle();
		for (const held of unanswered()) held.answer({ dailyAssignments: [duty('newer', '2026-04-04')] });
		await settle();

		expect(await pending).toBe('read');
		expect(assignmentIds()).toEqual(['newer']);
	});

	it('still applies a read first sent while the refresh is partway applied', async () => {
		const calendar = mountCalendar();
		const refresh = streamedCalendarWorkspace('org-1', refreshed, [duty('fresh', '2026-04-04')]);
		calendar.show(refresh.workspace);
		refresh.landAssignments();
		await settle();

		const pending = range.reread({ assignments: april });
		await settle();
		expect(unanswered().length).toBeGreaterThan(0);
		for (const held of unanswered()) held.answer({ dailyAssignments: [duty('after-refresh-began', '2026-04-04')] });
		await settle();
		refresh.landSpecialDays();
		await settle();

		expect(await pending).toBe('read');
		expect(assignmentIds()).toEqual(['after-refresh-began']);
	});

	it('drops every answer from the Organization the user left, including one sent before a refresh there', async () => {
		const calendar = mountCalendar();
		mountNeed(() => both(may));
		await settle();
		const beforeRefresh = reads[0];
		const refreshOne = streamedCalendarWorkspace('org-1', refreshed, [duty('org-1-fresh', '2026-05-04')]);
		calendar.show(refreshOne.workspace);
		refreshOne.landAssignments();
		await settle();

		endOrganizationLifetime();
		calendar.signIn('org-2');
		calendar.show(
			calendarWorkspace('org-2', june, [duty('org-2-slot', '2026-06-15')], [away('org-2-leave', '2026-06-15')])
		);
		await settle();
		refreshOne.landSpecialDays();
		beforeRefresh.answer({
			dailyAssignments: [duty('org-1-stale', '2026-05-04')],
			availabilityEntries: [away('org-1-stale-leave', '2026-05-04')]
		});
		await settle();

		expect(dailyAssignmentsStore.orgId).toBe('org-2');
		expect(assignmentIds()).toEqual(['org-2-slot']);
		expect(availabilityIds()).toEqual(['org-2-leave']);
	});
});
