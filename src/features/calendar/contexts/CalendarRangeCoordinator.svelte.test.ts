// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarRangeCoordinator, type CalendarRangeNeed } from './CalendarRangeCoordinator.svelte';
import { calendarWorkspaceLane } from '$features/calendar/calendarWorkspaceLane';
import { dailyAssignmentsStore } from '$features/calendar/stores/dailyAssignments.svelte';
import { LaneWorkspace, type LaneWorkspaceOptions } from '$lib/utils/laneWorkspace.svelte';
import { createCapabilityMap, type CapabilityLevel } from '$lib/access/memberAccessShape';
import { endOrganizationLifetime } from '$lib/stores/core';
import { confirmedChangesSentNow } from '$lib/test-support/confirmedChangeCookies';
import type { CalendarBootstrap, CalendarRangeData, CalendarWorkspaceResult } from '$features/calendar/calendar.types';
import type { CalendarCoverage, CalendarRangeRequest } from '$features/calendar/utils/calendarRange';
import type { DailyAssignment } from '$features/calendar/contracts';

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
	assignments: DailyAssignment[] = []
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
			availabilityEntries: { snapshotKey: key, items: [], range: carried },
			specialDays: { snapshotKey: key, items: [], range: carried },
			calendarAssignments: { snapshotKey: key, items: { types: [], assignments }, range: carried }
		}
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
const asked = () => reads.map(({ read }) => read);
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
	it('reads nothing for days the workspace carries and reads the unread days once for every need', async () => {
		mountCalendar();
		const march = mountNeed(() => both({ rangeStart: '2026-03-01', rangeEnd: '2026-03-31' }));
		const mayAndJune = mountNeed(() => both({ rangeStart: '2026-05-01', rangeEnd: '2026-06-30' }));
		const juneOnly = mountNeed(() => both(june));
		await settle();

		expect(march.matrixStatus).toBe('ready');
		expect(asked()).toEqual([
			{ rangeStart: '2026-05-01', rangeEnd: '2026-06-30', collections: ['availability', 'assignments'] }
		]);
		expect(mayAndJune.matrixStatus).toBe('ready');
		expect(juneOnly.matrixStatus).toBe('ready');
		expect(range.holds(both({ rangeStart: '2026-03-01', rangeEnd: '2026-06-30' }))).toBe(true);
	});

	it('pages forward with one read for both collections and back with one read per collection', async () => {
		source = calendarWorkspace('org-1', { rangeStart: '2026-07-03', rangeEnd: '2026-11-30' });
		mountCalendar();
		mountNeed(() => ({
			availability: { rangeStart: '2026-12-01', rangeEnd: '2026-12-31' },
			assignments: { rangeStart: '2026-09-02', rangeEnd: '2026-12-31' }
		}));
		await settle();
		mountNeed(() => ({
			availability: { rangeStart: '2026-06-01', rangeEnd: '2026-06-30' },
			assignments: { rangeStart: '2026-06-03', rangeEnd: '2026-06-30' }
		}));
		await settle();

		expect(asked()).toEqual([
			{ rangeStart: '2026-12-01', rangeEnd: '2026-12-31', collections: ['availability', 'assignments'] },
			{ rangeStart: '2026-06-01', rangeEnd: '2026-06-30', collections: ['availability', 'assignments'] }
		]);
	});

	it('fills the stores from a read, keeping the rows the workspace carried', async () => {
		source = calendarWorkspace('org-1', spring, [duty('carried', '2026-04-10')]);
		reply = (held) => held.answer({ dailyAssignments: [duty('read', '2026-05-04')] });
		mountCalendar();
		const need = mountNeed(() => both(may));
		await settle();

		expect(need.matrixStatus).toBe('ready');
		expect(dailyAssignmentsStore.assignments.map(({ id }) => id).sort()).toEqual(['carried', 'read']);
	});

	it('reads a span over 366 days in chunks, two at a time, and is ready once every chunk answers', async () => {
		reply = () => {};
		mountCalendar();
		const need = mountNeed(() => both({ rangeStart: '2027-01-01', rangeEnd: '2029-03-10' }));
		await settle();

		expect(asked()).toEqual([
			{ rangeStart: '2027-01-01', rangeEnd: '2028-01-01', collections: ['availability', 'assignments'] },
			{ rangeStart: '2028-01-02', rangeEnd: '2029-01-01', collections: ['availability', 'assignments'] }
		]);
		reads[0].answer();
		await vi.waitFor(() => expect(reads).toHaveLength(3));
		expect(reads[2].read).toEqual({
			rangeStart: '2029-01-02',
			rangeEnd: '2029-03-10',
			collections: ['availability', 'assignments']
		});
		reads[2].answer();
		await settle();
		expect(need.matrixStatus).toBe('loading');

		reads[1].answer();
		await settle();
		expect(need.matrixStatus).toBe('ready');
	});

	it('keeps an answered far span when a read of other days answers after it', async () => {
		reply = () => {};
		mountCalendar();
		const far = mountNeed(() => both({ rangeStart: '2028-06-01', rangeEnd: '2028-06-03' }));
		const near = mountNeed(() => both(may));
		await settle();

		reads[1].answer();
		reads[0].answer();
		await settle();

		expect(far.matrixStatus).toBe('ready');
		expect(near.matrixStatus).toBe('ready');
		expect(range.holds(both(spring))).toBe(true);
	});

	it('keeps reading after the need that asked unmounts, and applies the reply', async () => {
		reply = () => {};
		mountCalendar();
		const need = mountNeed(() => both(may));
		await settle();
		need.unmount();

		reads[0].answer({ dailyAssignments: [duty('read', '2026-05-04')] });
		await settle();

		expect(range.holds(both(may))).toBe(true);
		expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['read']);
	});

	it('reports a failed read only to the needs whose days it covered, and reads again on retry', async () => {
		reply = (held) => (held.read.rangeStart === may.rangeStart ? held.fail() : held.answer());
		mountCalendar();
		const failing = mountNeed(() => both(may));
		const other = mountNeed(() => both({ rangeStart: '2026-09-01', rangeEnd: '2026-09-30' }));
		await settle();
		mountNeed(() => both(may));
		await settle();

		expect(failing.matrixStatus).toBe('error');
		expect(other.matrixStatus).toBe('ready');
		expect(reads.filter(({ read }) => read.rangeStart === may.rangeStart)).toHaveLength(1);

		reply = (held) => held.answer();
		failing.retry();
		await settle();

		expect(failing.matrixStatus).toBe('ready');
		expect(reads.filter(({ read }) => read.rangeStart === may.rangeStart)).toHaveLength(2);
	});

	it('declares nothing while the coverage is null', async () => {
		mountCalendar();
		let coverage = $state<CalendarCoverage | null>(null);
		const need = mountNeed(() => coverage);
		await settle();

		expect(asked()).toEqual([]);
		expect(need.matrixStatus).toBe('loading');

		coverage = both(may);
		await settle();

		expect(asked()).toHaveLength(1);
		expect(need.matrixStatus).toBe('ready');
	});

	describe('after a workspace refresh in the same scope', () => {
		let calendar: ReturnType<typeof mountCalendar>;
		let mayAndJune: ReturnType<typeof mountNeed>;

		beforeEach(async () => {
			calendar = mountCalendar();
			mayAndJune = mountNeed(() => both({ rangeStart: '2026-05-01', rangeEnd: '2026-06-30' }));
			await settle();
			mayAndJune.unmount();
			loadRange.mockClear();
			reads = [];
		});

		const refresh = async () => {
			calendar.show(calendarWorkspace('org-1', spring));
			await settle();
		};

		it('keeps held days shown and reads them again only while a need shows them', async () => {
			const shown = mountNeed(() => both(may));
			reply = () => {};
			await refresh();

			expect(shown.matrixStatus).toBe('ready');
			expect(range.holds(both(june))).toBe(true);
			expect(asked()).toEqual([{ ...may, collections: ['availability', 'assignments'] }]);
			reads[0].answer();
			await settle();

			mountNeed(() => both(june));
			await settle();
			expect(asked()).toEqual([
				{ ...may, collections: ['availability', 'assignments'] },
				{ ...june, collections: ['availability', 'assignments'] }
			]);
		});

		it('keeps held days shown when reading them again fails, and an unheld need still reports the error', async () => {
			reply = (held) => held.fail();
			const shown = mountNeed(() => both(may));
			const unheld = mountNeed(() => both({ rangeStart: '2026-09-01', rangeEnd: '2026-09-30' }));
			await refresh();

			expect(shown.matrixStatus).toBe('ready');
			expect(shown.heldRereadFailed).toBe(true);
			expect(unheld.matrixStatus).toBe('error');
			expect(unheld.heldRereadFailed).toBe(false);
		});

		it('leaves a failed refresh to the workspace when the workspace refresh itself failed', async () => {
			reply = (held) => held.fail();
			const shown = mountNeed(() => both(may));
			calendar.show(Promise.reject(new Error('offline')));
			await settle();

			expect(shown.matrixStatus).toBe('ready');
			expect(shown.heldRereadFailed).toBe(false);
		});

		it('reports the failed refresh of held days even when their Events were never read', async () => {
			reply = (held) => held.fail();
			const shown = mountNeed(() => ({ ...both(may), events: may }));
			await refresh();

			expect(shown.heldRereadFailed).toBe(true);
			expect(shown.eventsStatus).toBe('error');
		});

		it('leaves a failed first Events read of carried days to the Events region', async () => {
			reply = (held) => held.fail();
			const shown = mountNeed(() => ({ ...both(april), events: april }));
			await refresh();

			expect(shown.heldRereadFailed).toBe(false);
			expect(shown.eventsStatus).toBe('error');
		});

		it('reads the days a need shows while the reads a refresh superseded never answer', async () => {
			reply = () => {};
			const far = mountNeed(() => both({ rangeStart: '2027-06-01', rangeEnd: '2027-06-30' }));
			const farther = mountNeed(() => both({ rangeStart: '2028-06-01', rangeEnd: '2028-06-30' }));
			await settle();

			reply = (held) => held.answer();
			await refresh();

			expect(far.matrixStatus).toBe('ready');
			expect(farther.matrixStatus).toBe('ready');
		});

		it('drops the reply to a read a newer refresh superseded, and reads the days again', async () => {
			reply = () => {};
			mountNeed(() => both(may));
			await refresh();
			const superseded = reads[0];

			await refresh();
			superseded.answer({ dailyAssignments: [duty('superseded', '2026-05-04')] });
			await settle();

			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual([]);
			expect(asked()).toEqual([
				{ ...may, collections: ['availability', 'assignments'] },
				{ ...may, collections: ['availability', 'assignments'] }
			]);
		});
	});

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

		it('reads nothing for a member who cannot view the Calendar', async () => {
			const calendar = mountCalendar();
			calendar.signIn('org-1', 'none');
			mountNeed(() => both(may));
			await settle();

			expect(asked()).toEqual([]);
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

	describe('when a refresh denies Calendar access', () => {
		const deny = () => Promise.resolve({ laneKey: 'calendar' as const, access: 'restricted' as const });

		it('abandons an assignments reread that lands as the denial clears the stores', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.rereadAssignments(april);
			await settle();

			reads[0].answer({ dailyAssignments: [duty('read', '2026-04-04')] });
			calendar.show(deny());

			expect(await pending).toBe('abandoned');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual([]);
		});
	});

	describe('rereadAssignments', () => {
		it('applies the assignments read again and reports the read', async () => {
			reply = (held) => held.answer({ dailyAssignments: [duty('changed', '2026-04-04', 'p-2')] });
			mountCalendar();

			expect(await range.rereadAssignments(april)).toBe('read');
			expect(asked()).toEqual([{ ...april, collections: ['assignments'] }]);
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['changed']);
		});

		it('reports a failed read and leaves the stores as they were', async () => {
			source = calendarWorkspace('org-1', spring, [duty('carried', '2026-04-10')]);
			reply = (held) => held.fail();
			mountCalendar();

			expect(await range.rereadAssignments(april)).toBe('failed');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['carried']);
		});

		it('abandons a late reply from an Organization the user has left', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.rereadAssignments(april);
			await settle();

			endOrganizationLifetime();
			calendar.signIn('org-2');
			calendar.show(calendarWorkspace('org-2', spring, [duty('org-2-slot', '2026-04-15')]));
			await settle();
			reads[0].answer({ dailyAssignments: [duty('org-1-slot', '2026-04-04')] });

			expect(await pending).toBe('abandoned');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['org-2-slot']);
		});

		it('abandons a late reply once the workspace refreshed with newer assignments', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.rereadAssignments(april);
			await settle();

			calendar.show(calendarWorkspace('org-1', spring, [duty('refreshed', '2026-04-04', 'p-2')]));
			await settle();
			reads[0].answer({ dailyAssignments: [duty('reread', '2026-04-04')] });

			expect(await pending).toBe('abandoned');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['refreshed']);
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

		it('reads only the Events of carried days and keeps what it returns', async () => {
			reply = (held) => held.answer(loaded());
			mountCalendar();
			const need = mountNeed(() => withEvents);
			await settle();

			expect(asked()).toEqual([{ ...april, collections: ['events'] }]);
			expect(range.projection.events).toEqual(projection.events);
			expect(need.eventsStatus).toBe('ready');
		});

		it('asks for no Events when the need shows none', async () => {
			mountCalendar();
			const need = mountNeed(() => both(april));
			await settle();

			expect(asked()).toEqual([]);
			expect(need.eventsStatus).toBe('ready');
		});

		it('leaves the matrix ready when only the projection failed, and reads again only on retry', async () => {
			reply = (held) => held.answer({ projection: { kind: 'failed' } });
			mountCalendar();
			const need = mountNeed(() => withEvents);
			await settle();
			mountNeed(() => withEvents);
			await settle();

			expect(asked()).toHaveLength(1);
			expect(need.matrixStatus).toBe('ready');
			expect(need.eventsStatus).toBe('error');

			reply = (held) => held.answer(loaded());
			need.retry();
			await settle();

			expect(asked()).toHaveLength(2);
			expect(need.eventsStatus).toBe('ready');
			expect(range.projection.events).toEqual(projection.events);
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

		it('reads the held Events again after a Tasking write and keeps the newer Tasking facts', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();
			expect(range.taskingFacts.needAction).toBe(2);

			reply = (held) => held.answer(loaded(1));
			expect(await range.rereadEvents()).toBe('read');

			expect(asked()[1]).toEqual({ ...april, collections: ['events'] });
			expect(range.taskingFacts.needAction).toBe(1);
			expect(range.taskingFacts.events.e1?.needAction).toBe(1);
		});

		it('keeps the newer reread when an older one answers last', async () => {
			reply = (held) => held.answer(loaded(3));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			reply = () => {};
			const older = range.rereadEvents();
			const newer = range.rereadEvents();
			reads[2].answer(loaded(1));
			expect(await newer).toBe('read');
			reads[1].answer(loaded(2));

			expect(await older).toBe('abandoned');
			expect(range.taskingFacts.needAction).toBe(1);
		});

		it('reads the Events again when a range read began before a reread', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			reply = () => {};
			const mayNeed = mountNeed(() => ({ ...both(may), events: may }));
			await settle();
			const olderRange = reads[1];

			reply = (held) => held.answer({ projection: { kind: 'failed' } });
			expect(await range.rereadEvents()).toBe('failed');
			reply = (held) => held.answer(loaded(1));
			olderRange.answer(loaded(2));
			await settle();

			expect(asked().at(-1)).toEqual({ ...may, collections: ['events'] });
			expect(range.taskingFacts.needAction).toBe(1);
			expect(mayNeed.eventsStatus).toBe('ready');
		});

		it('reads the held Events again two spans at a time', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			mountNeed(() => ({ events: { rangeStart: '2027-07-01', rangeEnd: '2027-07-31' } }));
			mountNeed(() => ({ events: { rangeStart: '2028-07-01', rangeEnd: '2028-07-31' } }));
			await settle();
			const before = reads.length;

			reply = () => {};
			const reread = range.rereadEvents();
			await settle();
			expect(reads.length - before).toBe(2);

			reads[before].answer(loaded(1));
			await settle();
			expect(reads.length - before).toBe(3);
			reads[before + 1].answer(loaded(1));
			reads[before + 2].answer(loaded(1));

			expect(await reread).toBe('read');
			expect(range.taskingFacts.needAction).toBe(1);
		});

		it('reads the Events again when a range read that began before a reread fails', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			reply = () => {};
			const mayNeed = mountNeed(() => ({ ...both(may), events: may }));
			await settle();
			const olderRange = reads[1];

			reply = (held) => held.answer(loaded(1));
			expect(await range.rereadEvents()).toBe('read');
			olderRange.fail();
			await settle();

			expect(asked().at(-1)).toEqual({ ...may, collections: ['events'] });
			expect(mayNeed.eventsStatus).toBe('ready');
			expect(mayNeed.matrixStatus).toBe('error');
		});

		it('stops reading for a reread that a newer reread or leaving the Calendar superseded', async () => {
			reply = (held) => held.answer(loaded(2));
			const calendar = mountCalendar();
			mountNeed(() => withEvents);
			mountNeed(() => ({ events: { rangeStart: '2027-07-01', rangeEnd: '2027-07-31' } }));
			mountNeed(() => ({ events: { rangeStart: '2028-07-01', rangeEnd: '2028-07-31' } }));
			await settle();
			const before = reads.length;

			reply = () => {};
			void range.rereadEvents();
			void range.rereadEvents();
			await settle();
			expect(reads.length - before).toBe(4);

			reads[before].answer(loaded(1));
			await settle();
			expect(reads.length - before).toBe(4);

			calendar.leave();
			reads[before + 2].answer(loaded(1));
			await settle();
			expect(reads.length - before).toBe(4);
		});

		it('keeps the held Tasking facts when reading them again fails', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			reply = (held) => held.answer({ projection: { kind: 'failed' } });
			expect(await range.rereadEvents()).toBe('failed');

			expect(range.taskingFacts.needAction).toBe(2);
		});
	});
});
