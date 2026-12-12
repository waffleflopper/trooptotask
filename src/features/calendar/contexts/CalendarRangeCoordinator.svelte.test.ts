// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	CalendarRangeCoordinator,
	rereadCalendarRange,
	type CalendarRangeNeed
} from './CalendarRangeCoordinator.svelte';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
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
import type { DailyAssignment, SpecialDay } from '$features/calendar/contracts';
import type { CalendarProjectionRead } from '$features/calendar/projection/calendarProjection';

type Range = { rangeStart: string; rangeEnd: string };

const spring = { rangeStart: '2026-03-01', rangeEnd: '2026-04-30' };
const april = { rangeStart: '2026-04-01', rangeEnd: '2026-04-30' };
const may = { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' };
const june = { rangeStart: '2026-06-01', rangeEnd: '2026-06-30' };
const both = (range: Range) => ({ availability: range, assignments: range });

const duty = (id: string, date: string, assigneeId = 'p-1'): DailyAssignment => ({
	id,
	date,
	assignmentTypeId: 'duty',
	assigneeId
});

function calendarWorkspace(
	orgId: string,
	carried: Range,
	assignments: DailyAssignment[] = [],
	projection?: CalendarBootstrap['projection']
): CalendarWorkspaceResult {
	const key = crypto.randomUUID();
	return {
		laneKey: 'calendar',
		data: { ...carried, availabilityRange: carried, projection } as CalendarBootstrap,
		hydration: {
			orgId,
			confirmedChangesByTab: confirmedChangesSentNow(),
			personnel: { snapshotKey: key, items: [] },
			groups: { snapshotKey: key, items: [] },
			statusTypes: { snapshotKey: key, items: [] },
			pinnedGroups: { snapshotKey: key, items: [] },
			availabilityEntries: { snapshotKey: key, items: [], range: carried },
			specialDays: { snapshotKey: key, items: [], range: carried },
			calendarAssignments: { snapshotKey: key, items: { types: [], assignments }, range: carried }
		}
	};
}

function streamedCalendarWorkspace(orgId: string, carried: Range, assignments: DailyAssignment[]) {
	const workspace = calendarWorkspace(orgId, carried);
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
	answer(overrides?: Partial<CalendarRangeData>): void;
	fail(): void;
}

let reads: HeldRead[];
let reply: (held: HeldRead) => void;
let shell: {
	org: { id: string };
	member: { role: string; capabilityMap: ReturnType<typeof createCapabilityMap>; scopeSet: null };
};
let source: ReturnType<LaneWorkspaceOptions<CalendarWorkspaceResult>['source']>;
let range: CalendarRangeCoordinator;
const unmounts: (() => void)[] = [];

const loadRange = vi.fn(
	(orgId: string, read: CalendarRangeRequest) =>
		new Promise<CalendarRangeData>((resolve, reject) => {
			const held: HeldRead = {
				orgId,
				read,
				answer: (overrides) => resolve(answerTo(read, overrides)),
				fail: () => reject(new Error('offline'))
			};
			reads.push(held);
			reply(held);
		})
);
const settle = async () => {
	for (let i = 0; i < 5; i += 1) await Promise.resolve();
	flushSync();
};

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

beforeEach(() => {
	endOrganizationLifetime();
	for (const store of Object.values(calendarWorkspaceLane)) store.unload();
	loadRange.mockClear();
	reads = [];
	reply = (held) => held.answer();
	shell = {
		org: { id: 'org-1' },
		member: { role: 'member', capabilityMap: createCapabilityMap('view'), scopeSet: null }
	};
	source = calendarWorkspace('org-1', spring);
});

afterEach(() => {
	while (unmounts.length) unmounts.pop()?.();
});

describe('CalendarRangeCoordinator', () => {
	describe('after a change of Organization', () => {
		it('forgets every held day and drops the late reply from the Organization the user left', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const need = mountNeed(() => both(may));
			await settle();
			const late = reads[0];

			endOrganizationLifetime();
			calendar.signIn('org-2');
			expect(range.holds(both(spring))).toBe(false);
			calendar.show(calendarWorkspace('org-2', june, [duty('org-2-slot', '2026-06-15')]));
			await settle();
			late.answer({ dailyAssignments: [duty('org-1-slot', '2026-05-04')] });
			await settle();

			expect(dailyAssignmentsStore.orgId).toBe('org-2');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['org-2-slot']);
			expect(range.holds(both(june))).toBe(true);
			expect(range.holds(both(spring))).toBe(false);
			expect(need.matrixStatus).toBe('loading');
			expect(reads.at(-1)).toMatchObject({ orgId: 'org-2', read: { ...may } });
		});
	});

	describe('after the Calendar is left', () => {
		it('never applies a read still queued when the user moved to another Organization', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const need = mountNeed(() => both({ rangeStart: '2027-01-01', rangeEnd: '2029-03-10' }));
			await settle();
			const [first, second] = reads;

			need.unmount();
			calendar.leave();
			endOrganizationLifetime();
			shell = { ...shell, org: { id: 'org-2' } };
			source = calendarWorkspace('org-2', june, [duty('org-2-slot', '2026-06-15')]);
			mountCalendar();
			await settle();
			reply = (held) => held.answer({ dailyAssignments: [duty('org-1-slot', '2029-01-05')] });
			first.answer();
			second.answer();
			await settle();

			expect(dailyAssignmentsStore.orgId).toBe('org-2');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['org-2-slot']);
		});

		it('drops the reply to a read from the Calendar the user left when they come back to it', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const need = mountNeed(() => both(may));
			await settle();
			const late = reads[0];

			need.unmount();
			calendar.leave();
			source = calendarWorkspace('org-1', { rangeStart: '2026-03-01', rangeEnd: '2026-05-31' }, [
				duty('current', '2026-05-04')
			]);
			mountCalendar();
			await settle();
			late.answer({ dailyAssignments: [duty('left', '2026-05-04', 'p-2')] });
			await settle();

			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['current']);
		});
	});

	describe('reread', () => {
		const assignmentIds = () => dailyAssignmentsStore.assignments.map(({ id }) => id).sort();

		it('abandons when the Organization changes, and never applies the late reply', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.reread({ assignments: april });
			await settle();

			endOrganizationLifetime();
			expect(await pending).toBe('abandoned');
			calendar.signIn('org-2');
			calendar.show(calendarWorkspace('org-2', spring, [duty('org-2-slot', '2026-04-15')]));
			await settle();
			reads[0].answer({ dailyAssignments: [duty('org-1-slot', '2026-04-04')] });
			await settle();

			expect(assignmentIds()).toEqual(['org-2-slot']);
		});

		it('keeps a reread asked in the next Organization when a late reply from the last one lands', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			mountNeed(() => both(may)).unmount();
			await settle();
			const late = reads[0];

			endOrganizationLifetime();
			calendar.signIn('org-2');
			calendar.show(calendarWorkspace('org-2', spring));
			await settle();
			const pending = range.reread({ assignments: april });
			await settle();
			late.answer();
			await settle();
			reads[1].answer({ dailyAssignments: [duty('org-2-slot', '2026-04-04')] });

			expect(reads[1]).toMatchObject({ orgId: 'org-2', read: { ...april, collections: ['assignments'] } });
			expect(await pending).toBe('read');
			expect(assignmentIds()).toEqual(['org-2-slot']);
		});

		it('abandons when the Calendar is left, and applies nothing more', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.reread({ assignments: april });
			await settle();

			calendar.leave();
			expect(await pending).toBe('abandoned');
			reads[0].answer({ dailyAssignments: [duty('left', '2026-04-04')] });
			await settle();

			expect(assignmentIds()).toEqual([]);
		});
	});

	describe('while a same-scope refresh is partway applied', () => {
		const assignmentIds = () => dailyAssignmentsStore.assignments.map(({ id }) => id).sort();
		const refreshed = { rangeStart: '2026-03-01', rangeEnd: '2026-05-31' };

		it.each([
			['reread', '2026-04-04', () => void range.reread({ assignments: april })],
			['need', '2026-05-04', () => void mountNeed(() => both(may))]
		])(
			'never lets the reply to a %s sent before the refresh overwrite the rows it applied',
			async (_kind, day, askBeforeRefresh) => {
				reply = () => {};
				const calendar = mountCalendar();
				askBeforeRefresh();
				await settle();
				const older = reads[0];

				const refresh = streamedCalendarWorkspace('org-1', refreshed, [duty('fresh', day)]);
				calendar.show(refresh.workspace);
				refresh.landAssignments();
				await settle();
				older.answer({ dailyAssignments: [duty('stale', day)] });
				await settle();

				expect(assignmentIds()).toEqual(['fresh']);

				refresh.landSpecialDays();
				await settle();

				expect(assignmentIds()).toEqual(['fresh']);
			}
		);

		it('applies the reply to a read sent once the refresh has finished', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			await settle();

			const refresh = streamedCalendarWorkspace('org-1', refreshed, [duty('fresh', '2026-04-04')]);
			calendar.show(refresh.workspace);
			refresh.landAssignments();
			refresh.landSpecialDays();
			await settle();
			const pending = range.reread({ assignments: april });
			await settle();
			reads.at(-1)?.answer({ dailyAssignments: [duty('newer', '2026-04-04')] });

			expect(await pending).toBe('read');
			expect(assignmentIds()).toEqual(['newer']);
		});
	});

	describe('rereadCalendarRange', () => {
		let current = true;

		beforeEach(() => {
			dailyAssignmentsStore.load([], [duty('held', '2026-04-04')], 'org-1');
		});

		it.each([
			['the user left the Organization', () => true, endOrganizationLifetime],
			['the caller stopped being current', () => current, () => (current = false)]
		])('applies nothing once %s', async (_name, isCurrent, leave) => {
			current = true;
			reply = () => {};
			const pending = rereadCalendarRange({ orgId: 'org-1', coverage: { assignments: april }, isCurrent, loadRange });
			await settle();

			leave();
			reads[0].answer({ dailyAssignments: [duty('late', '2026-04-04')] });

			expect(await pending).toBe('abandoned');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['held']);
		});
	});

	describe('projection', () => {
		const withEvents = { ...both(april), events: april };
		const projection = {
			events: [
				{
					id: 'e1',
					title: 'Field exercise',
					startsOn: '2026-04-04',
					endsOn: '2026-04-06',
					cancelled: false,
					hasWork: false,
					host: null
				}
			],
			suspenses: [],
			commitments: []
		};
		const facts = (needAction: number) => ({
			taskings: {},
			events: {
				e1: {
					total: 2,
					needAction,
					overdue: 0,
					blocked: needAction,
					needPeople: 0,
					fullyStaffedAndReady: 0,
					conflicts: 0
				}
			},
			needAction
		});
		const loaded = (needAction = 1) => ({
			projection: { kind: 'loaded' as const, facts: facts(needAction), ...projection }
		});

		describe('streamed in the bootstrap', () => {
			const streamed = () => Promise.withResolvers<CalendarProjectionRead>();
			const springEvents = { ...both(spring), events: spring };

			it('shows the opening range Events without asking the server for them', async () => {
				const opening = streamed();
				source = calendarWorkspace('org-1', spring, [], opening.promise);
				mountCalendar();
				const need = mountNeed(() => springEvents);
				await settle();

				expect(need.eventsStatus).toBe('loading');

				opening.resolve(loaded().projection);
				await settle();

				expect(need.eventsStatus).toBe('ready');
				expect(range.projection.events.map(({ id }) => id)).toEqual(['e1']);
				expect(range.taskingFacts.needAction).toBe(1);
				expect(loadRange).not.toHaveBeenCalled();
			});

			it('reads no Events when the Organization has Events & Taskings off', async () => {
				mountCalendar();
				const need = mountNeed(() => both(spring));
				await settle();

				expect(need.eventsStatus).toBe('ready');
				expect(loadRange).not.toHaveBeenCalled();
			});

			it('still reads the days of Events the bootstrap did not cover', async () => {
				reply = () => {};
				source = calendarWorkspace('org-1', spring, [], Promise.resolve(loaded().projection));
				mountCalendar();
				mountNeed(() => ({ ...both(may), events: may }));
				mountNeed(() => springEvents);
				await settle();

				expect(reads.map(({ read }) => read)).toEqual([
					{ ...may, collections: ['availability', 'assignments', 'events'] }
				]);
			});

			it.each([
				['refuses the Events', (opening: ReturnType<typeof streamed>) => opening.resolve({ kind: 'failed' })],
				['fails', (opening: ReturnType<typeof streamed>) => opening.reject(new Error('stream closed'))]
			])('offers a retry that reads them from the server when the stream %s', async (_how, end) => {
				const opening = streamed();
				source = calendarWorkspace('org-1', spring, [], opening.promise);
				mountCalendar();
				const need = mountNeed(() => springEvents);
				await settle();

				end(opening);
				await settle();

				expect(need.eventsStatus).toBe('error');
				expect(loadRange).not.toHaveBeenCalled();

				reply = (held) => held.answer(loaded(2));
				need.retry();
				await settle();

				expect(reads.map(({ read }) => read)).toEqual([{ ...spring, collections: ['events'] }]);
				expect(need.eventsStatus).toBe('ready');
				expect(range.taskingFacts.needAction).toBe(2);
			});

			it('reads Events from the server for a reread asked before the refresh reached the Calendar', async () => {
				reply = () => {};
				const calendar = mountCalendar();
				await settle();

				const opening = streamed();
				const refresh = streamedCalendarWorkspace('org-1', spring, []);
				refresh.workspace.data = { ...refresh.workspace.data, projection: opening.promise };
				calendar.show(refresh.workspace);
				const pending = range.reread({ events: spring });
				await settle();
				refresh.landAssignments();
				refresh.landSpecialDays();
				await settle();
				opening.resolve(loaded(1).projection);
				await settle();
				reads.at(-1)?.answer(loaded(2));

				expect(await pending).toBe('read');
				expect(range.taskingFacts.needAction).toBe(2);
			});

			it('never lets the opening Events overwrite a newer read of them', async () => {
				const opening = streamed();
				source = calendarWorkspace('org-1', spring, [], opening.promise);
				mountCalendar();
				const need = mountNeed(() => springEvents);
				await settle();

				reply = (held) => held.answer(loaded(2));
				void range.reread({ events: spring });
				await settle();
				opening.resolve(loaded(1).projection);
				await settle();

				expect(need.eventsStatus).toBe('ready');
				expect(range.taskingFacts.needAction).toBe(2);
			});
		});

		it('forgets the Events it holds when the Organization changes', async () => {
			reply = (held) => held.answer(loaded());
			const calendar = mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			endOrganizationLifetime();
			calendar.signIn('org-2');

			expect(range.projection.events).toEqual([]);
			expect(range.taskingFacts.needAction).toBe(0);
		});
	});
});
