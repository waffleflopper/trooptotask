// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	CalendarRangeCoordinator,
	rereadCalendarRange,
	type CalendarRangeNeed
} from './CalendarRangeCoordinator.svelte';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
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

		it('reads the days a need shows right after a refresh, without waiting for the reads it superseded', async () => {
			reply = () => {};
			const far = mountNeed(() => both({ rangeStart: '2027-06-01', rangeEnd: '2027-06-30' }));
			const farther = mountNeed(() => both({ rangeStart: '2028-06-01', rangeEnd: '2028-06-30' }));
			mountNeed(() => both({ rangeStart: '2029-06-01', rangeEnd: '2029-06-30' }));
			await settle();
			const superseded = [...reads];

			await refresh();
			expect(reads).toHaveLength(4);

			superseded[0].answer({ dailyAssignments: [duty('superseded-2027', '2027-06-04')] });
			superseded[1].answer({ dailyAssignments: [duty('superseded-2028', '2028-06-04')] });
			await settle();
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual([]);
			expect(reads).toHaveLength(4);

			reads[2].answer();
			reads[3].answer();
			await settle();

			expect(far.matrixStatus).toBe('ready');
			expect(farther.matrixStatus).toBe('ready');
			expect(reads).toHaveLength(5);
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

	describe('reread', () => {
		const availabilityOf = (id: string, date: string) => ({
			id,
			personnelId: 'p-1',
			statusTypeId: 'leave',
			startDate: date,
			endDate: date,
			note: null
		});
		const availabilityIds = () => availabilityStore.items.map(({ id }) => id).sort();
		const assignmentIds = () => dailyAssignmentsStore.assignments.map(({ id }) => id).sort();

		it('reads held days fresh, applies them and reports the read', async () => {
			source = calendarWorkspace('org-1', spring, [duty('carried', '2026-04-04')]);
			reply = (held) => held.answer({ dailyAssignments: [duty('changed', '2026-04-04', 'p-2')] });
			mountCalendar();

			expect(await range.reread({ assignments: april })).toBe('read');
			expect(asked()).toEqual([{ ...april, collections: ['assignments'] }]);
			expect(assignmentIds()).toEqual(['changed']);
		});

		it('reads nothing for empty coverage', async () => {
			mountCalendar();

			expect(await range.reread({})).toBe('read');
			expect(asked()).toEqual([]);
		});

		it('holds the days it read, so a need over them reads nothing more', async () => {
			mountCalendar();

			expect(await range.reread({ availability: june })).toBe('read');
			const need = mountNeed(() => ({ availability: june }));
			await settle();

			expect(range.holds({ availability: june })).toBe(true);
			expect(need.matrixStatus).toBe('ready');
			expect(asked()).toEqual([{ ...june, collections: ['availability'] }]);
		});

		it('reports its failure only to the caller and leaves the stores and every need as they were', async () => {
			source = calendarWorkspace('org-1', spring, [duty('carried', '2026-04-10')]);
			mountCalendar();
			const shown = mountNeed(() => both(april));
			reply = (held) => held.fail();

			expect(await range.reread({ assignments: april })).toBe('failed');
			reply = (held) => held.answer();
			const unheld = mountNeed(() => both(june));
			await settle();

			expect(assignmentIds()).toEqual(['carried']);
			expect(shown.matrixStatus).toBe('ready');
			expect(shown.heldRereadFailed).toBe(false);
			expect(unheld.matrixStatus).toBe('ready');
		});

		it('reads a span over 366 days in chunks, two at a time, and reports the read once every chunk answers', async () => {
			reply = () => {};
			mountCalendar();
			let result: string | undefined;
			void range.reread({ availability: { rangeStart: '2027-01-01', rangeEnd: '2029-03-10' } }).then((value) => {
				result = value;
			});
			await settle();

			expect(asked()).toEqual([
				{ rangeStart: '2027-01-01', rangeEnd: '2028-01-01', collections: ['availability'] },
				{ rangeStart: '2028-01-02', rangeEnd: '2029-01-01', collections: ['availability'] }
			]);
			reads[0].answer();
			reads[1].answer();
			await settle();
			expect(result).toBeUndefined();
			expect(reads[2].read).toEqual({
				rangeStart: '2029-01-02',
				rangeEnd: '2029-03-10',
				collections: ['availability']
			});

			reads[2].answer();
			await settle();
			expect(result).toBe('read');
		});

		it('leaves before every need read still waiting for a transport', async () => {
			reply = () => {};
			mountCalendar();
			mountNeed(() => both({ rangeStart: '2027-01-01', rangeEnd: '2027-01-31' }));
			mountNeed(() => both({ rangeStart: '2027-02-01', rangeEnd: '2027-02-28' }));
			await settle();
			mountNeed(() => both({ rangeStart: '2027-09-01', rangeEnd: '2027-09-30' }));
			await settle();
			void range.reread({ availability: june });
			expect(reads).toHaveLength(2);

			reads[0].answer();
			await settle();

			expect(reads[2].read).toEqual({ ...june, collections: ['availability'] });
		});

		it('reads its days again when the workspace refreshes in the same scope, and applies only the new reply', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.reread({ assignments: april });
			await settle();

			calendar.show(calendarWorkspace('org-1', spring, [duty('refreshed', '2026-04-04', 'p-2')]));
			await settle();
			expect(asked()).toEqual([
				{ ...april, collections: ['assignments'] },
				{ ...april, collections: ['assignments'] }
			]);
			reads[0].answer({ dailyAssignments: [duty('before-refresh', '2026-04-04')] });
			await settle();
			expect(assignmentIds()).toEqual(['refreshed']);

			reads[1].answer({ dailyAssignments: [duty('after-refresh', '2026-04-04')] });
			expect(await pending).toBe('read');
			expect(assignmentIds()).toEqual(['after-refresh']);
		});

		it('takes the overlapping assignment days over from a read already on its way, whose other days are read again', async () => {
			reply = () => {};
			mountCalendar();
			const may = mountNeed(() => ({ assignments: { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' } }));
			await settle();
			const beforeSave = reads[0];
			reply = (held) => held.answer({ dailyAssignments: [duty('saved', '2026-05-04')] });

			expect(await range.reread({ assignments: { rangeStart: '2026-05-04', rangeEnd: '2026-05-04' } })).toBe('read');
			beforeSave.answer({ dailyAssignments: [duty('before-save', '2026-05-10')] });
			await settle();

			expect(assignmentIds()).toEqual(['saved']);
			expect(asked().slice(2)).toEqual([
				{ rangeStart: '2026-05-01', rangeEnd: '2026-05-03', collections: ['assignments'] },
				{ rangeStart: '2026-05-05', rangeEnd: '2026-05-31', collections: ['assignments'] }
			]);
			expect(may.matrixStatus).toBe('ready');
		});

		it('leaves an assignments read already on its way over other days to apply', async () => {
			reply = () => {};
			mountCalendar();
			mountNeed(() => ({ assignments: { rangeStart: '2026-09-01', rangeEnd: '2026-09-30' } }));
			await settle();
			const september = reads[0];
			reply = (held) => held.answer({ dailyAssignments: [duty('saved', '2026-05-04')] });

			expect(await range.reread({ assignments: { rangeStart: '2026-05-04', rangeEnd: '2026-05-04' } })).toBe('read');
			september.answer({ dailyAssignments: [duty('september', '2026-09-10')] });
			await settle();

			expect(assignmentIds()).toEqual(['saved', 'september']);
			expect(asked()).toHaveLength(2);
		});

		it('takes over the assignment days its read covers alongside another collection from a read already on its way', async () => {
			reply = () => {};
			mountCalendar();
			const may1 = { rangeStart: '2026-05-01', rangeEnd: '2026-05-01' };
			mountNeed(() => ({ assignments: may1 }));
			await settle();
			const beforeSave = reads[0];
			reply = (held) => held.answer({ dailyAssignments: [duty('fresh', '2026-05-01')] });

			expect(
				await range.reread({
					availability: { rangeStart: '2026-05-01', rangeEnd: '2026-05-02' },
					assignments: { rangeStart: '2026-05-02', rangeEnd: '2026-05-03' }
				})
			).toBe('read');
			beforeSave.answer({ dailyAssignments: [duty('before-save', '2026-05-01')] });
			await settle();

			expect(assignmentIds()).toEqual(['fresh']);
			expect(asked()).toHaveLength(2);
		});

		it('fails a reread when the need read still covering its days fails too', async () => {
			reply = () => {};
			mountCalendar();
			const pending = range.reread({ assignments: june });
			await settle();
			mountNeed(() => ({
				availability: { rangeStart: '2026-05-01', rangeEnd: '2026-06-30' },
				assignments: may
			}));
			await settle();
			expect(asked()).toEqual([
				{ ...june, collections: ['assignments'] },
				{ rangeStart: '2026-05-01', rangeEnd: '2026-06-30', collections: ['availability', 'assignments'] }
			]);

			reads[0].fail();
			await settle();
			reads[1].fail();

			expect(await pending).toBe('failed');
			expect(reads).toHaveLength(2);
		});

		it('keeps an older reread waiting on its own replacement read when a newer, wider read fails', async () => {
			reply = () => {};
			mountCalendar();
			const older = range.reread({ assignments: may });
			await settle();
			const original = reads[0];
			const newer = range.reread({
				availability: { rangeStart: '2026-04-01', rangeEnd: '2026-05-31' },
				assignments: april
			});
			await settle();
			const replacement = reads[1];
			expect(replacement.read).toEqual({ ...may, collections: ['assignments'] });

			original.answer({ dailyAssignments: [duty('original', '2026-05-04')] });
			await settle();
			reads[2].fail();
			expect(await newer).toBe('failed');
			replacement.answer({ dailyAssignments: [duty('replacement', '2026-05-04')] });

			expect(await older).toBe('read');
			expect(assignmentIds()).toEqual(['replacement']);
		});

		it('fails an older reread when the read replacing its days fails, and never applies its original reply', async () => {
			reply = () => {};
			mountCalendar();
			const older = range.reread({ assignments: may });
			await settle();
			const olderRead = reads[0];
			reply = (held) => held.fail();

			const newer = range.reread({
				availability: { rangeStart: '2026-04-01', rangeEnd: '2026-05-31' },
				assignments: april
			});

			expect(await newer).toBe('failed');
			expect(await older).toBe('failed');
			olderRead.answer({ dailyAssignments: [duty('late', '2026-05-04')] });
			await settle();
			expect(assignmentIds()).toEqual([]);
		});

		it('drops an availability reply sent before a write over other days, since its rows can reach the reread days', async () => {
			reply = () => {};
			mountCalendar();
			const may10 = { rangeStart: '2026-05-10', rangeEnd: '2026-05-10' };
			const shown = mountNeed(() => ({ availability: may10 }));
			await settle();
			const beforeDelete = reads[0];
			reply = (held) => held.answer();

			expect(await range.reread({ availability: { rangeStart: '2026-05-04', rangeEnd: '2026-05-04' } })).toBe('read');
			beforeDelete.answer({
				availabilityEntries: [{ ...availabilityOf('deleted', '2026-05-04'), endDate: '2026-05-10' }]
			});
			await settle();

			expect(availabilityIds()).toEqual([]);
			expect(asked().at(-1)).toEqual({ ...may10, collections: ['availability'] });
			expect(shown.matrixStatus).toBe('ready');
		});

		it('sends no more chunks once it has failed', async () => {
			reply = () => {};
			mountCalendar();
			const pending = range.reread({ availability: { rangeStart: '2027-01-01', rangeEnd: '2029-03-10' } });
			await settle();

			reads[0].fail();
			expect(await pending).toBe('failed');
			reads[1].answer();
			await settle();

			expect(reads).toHaveLength(2);
		});

		it.each([
			['ends before it starts', { rangeStart: '2026-05-10', rangeEnd: '2026-05-01' }],
			['names no date', { rangeStart: 'bad', rangeEnd: 'bad' }]
		])('reads nothing for a span that %s, and reports it read', async (_, span) => {
			mountCalendar();

			const result = await Promise.race([
				range.reread({ events: span, availability: span }),
				settle().then(() => 'waiting')
			]);

			expect(result).toBe('read');
			expect(asked()).toEqual([]);
		});

		it('reports a reply the stores cannot take as failed, and holds none of its days', async () => {
			reply = (held) => held.answer({ dailyAssignments: [null as never] });
			mountCalendar();

			expect(await range.reread({ assignments: june })).toBe('failed');
			expect(range.holds({ assignments: june })).toBe(false);
		});

		it('reads the days a queued need also waits for only once', async () => {
			reply = () => {};
			mountCalendar();
			mountNeed(() => both({ rangeStart: '2027-01-01', rangeEnd: '2027-01-31' }));
			mountNeed(() => both({ rangeStart: '2027-02-01', rangeEnd: '2027-02-28' }));
			await settle();
			const september = { rangeStart: '2027-09-01', rangeEnd: '2027-09-30' };
			const need = mountNeed(() => ({ assignments: september }));
			await settle();
			const pending = range.reread({ assignments: september });

			reads[0].answer();
			reads[1].answer();
			await settle();
			reads.slice(2).forEach((held) => held.answer());

			expect(await pending).toBe('read');
			await settle();
			expect(asked().filter(({ rangeStart }) => rangeStart === september.rangeStart)).toEqual([
				{ ...september, collections: ['assignments'] }
			]);
			expect(need.matrixStatus).toBe('ready');
		});

		it.each([0, 1, 2, 3, 4, 5, 6])(
			'settles from the reply only when no refresh %i microtasks after it read the days again',
			async (ticks) => {
				reply = () => {};
				const calendar = mountCalendar();
				let result: string | undefined;
				void range.reread({ assignments: april }).then((value) => (result = value));
				await settle();

				reads[0].answer({ dailyAssignments: [duty('before-refresh', '2026-04-04')] });
				for (let i = 0; i < ticks; i += 1) await Promise.resolve();
				calendar.show(calendarWorkspace('org-1', spring));
				await settle();

				expect([
					[undefined, 2],
					['read', 1]
				]).toContainEqual([result, reads.length]);
				reads[1]?.answer();
				await settle();
				expect(result).toBe('read');
			}
		);

		it('waits on a newer reread over the same days instead of reading them a third time', async () => {
			reply = () => {};
			mountCalendar();
			const older = range.reread({ assignments: april });
			await settle();
			const newer = range.reread({ assignments: april });
			await settle();

			reads[1].answer({ dailyAssignments: [duty('newer', '2026-04-04')] });
			reads[0].answer({ dailyAssignments: [duty('older', '2026-04-04')] });

			expect(await newer).toBe('read');
			expect(await older).toBe('read');
			expect(asked()).toHaveLength(2);
			expect(assignmentIds()).toEqual(['newer']);
		});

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

		it('abandons when access changes, and reads nothing while it cannot view the Calendar', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.reread({ assignments: april });
			await settle();

			calendar.signIn('org-1', 'none');

			expect(await pending).toBe('abandoned');
			expect(await range.reread({ assignments: april })).toBe('abandoned');
			expect(reads).toHaveLength(1);
		});

		it('abandons a reread that lands as a denial clears the stores', async () => {
			reply = () => {};
			const calendar = mountCalendar();
			const pending = range.reread({ assignments: april });
			await settle();

			reads[0].answer({ dailyAssignments: [duty('read', '2026-04-04')] });
			calendar.show(Promise.resolve({ laneKey: 'calendar' as const, access: 'restricted' as const }));

			expect(await pending).toBe('abandoned');
			expect(assignmentIds()).toEqual([]);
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

		it('reads nothing and abandons when asked after the Calendar is left', async () => {
			const calendar = mountCalendar();
			calendar.leave();

			expect(await range.reread({ assignments: april })).toBe('abandoned');
			expect(asked()).toEqual([]);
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

	describe('rereadCalendarRange', () => {
		let current = true;

		beforeEach(() => {
			dailyAssignmentsStore.load([], [duty('held', '2026-04-04')], 'org-1');
		});

		it('reads the days fresh into the stores, two at a time', async () => {
			reply = () => {};
			const pending = rereadCalendarRange({
				orgId: 'org-1',
				coverage: { assignments: { rangeStart: '2026-01-01', rangeEnd: '2028-06-30' } },
				isCurrent: () => true,
				loadRange
			});
			await settle();
			expect(reads).toHaveLength(2);

			reads[0].answer({ dailyAssignments: [duty('reread', '2026-04-04', 'p-2')] });
			await settle();
			reads[1].answer();
			reads[2].answer();

			expect(await pending).toBe('read');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['reread']);
		});

		it('reports a failed read and leaves the stores as they were', async () => {
			reply = (held) => held.fail();

			expect(
				await rereadCalendarRange({
					orgId: 'org-1',
					coverage: { assignments: april },
					isCurrent: () => true,
					loadRange
				})
			).toBe('failed');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['held']);
		});

		it('applies no chunk when a later chunk fails', async () => {
			reply = () => {};
			const pending = rereadCalendarRange({
				orgId: 'org-1',
				coverage: { assignments: { rangeStart: '2026-01-01', rangeEnd: '2028-06-30' } },
				isCurrent: () => true,
				loadRange
			});
			await settle();

			reads[0].answer({ dailyAssignments: [duty('reread', '2026-04-04', 'p-2')] });
			await settle();
			reads[1].fail();

			expect(await pending).toBe('failed');
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['held']);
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

		it('reads the Events of the given days again after a Tasking write and keeps the newer Tasking facts', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();
			expect(range.taskingFacts.needAction).toBe(2);

			reply = (held) => held.answer(loaded(1));
			expect(await range.reread({ events: april })).toBe('read');

			expect(asked()[1]).toEqual({ ...april, collections: ['events'] });
			expect(range.taskingFacts.needAction).toBe(1);
			expect(range.taskingFacts.events.e1?.needAction).toBe(1);
		});

		it('fails a reread when the need read still covering its Events is refused', async () => {
			reply = () => {};
			mountCalendar();
			const pending = range.reread({ events: june });
			await settle();
			mountNeed(() => ({ availability: { rangeStart: '2026-05-01', rangeEnd: '2026-06-30' }, events: may }));
			await settle();
			expect(asked()).toEqual([
				{ ...june, collections: ['events'] },
				{ rangeStart: '2026-05-01', rangeEnd: '2026-06-30', collections: ['availability', 'events'] }
			]);

			reads[0].fail();
			await settle();
			reads[1].answer({ projection: { kind: 'failed' } });

			expect(await Promise.race([pending, settle().then(() => 'waiting')])).toBe('failed');
			expect(reads).toHaveLength(2);
		});

		it('keeps the held Tasking facts when reading them again is refused', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			const need = mountNeed(() => withEvents);
			await settle();

			reply = (held) => held.answer({ projection: { kind: 'failed' } });
			expect(await range.reread({ events: april })).toBe('failed');

			expect(range.taskingFacts.needAction).toBe(2);
			expect(need.eventsStatus).toBe('ready');
		});

		it('takes the Events over from a read already on its way over other days, which still applies its other collections', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			reply = () => {};
			const mayNeed = mountNeed(() => ({ ...both(may), events: may }));
			await settle();
			const beforeWrite = reads[1];

			reply = (held) => held.answer(loaded(1));
			expect(await range.reread({ events: april })).toBe('read');
			beforeWrite.answer({ ...loaded(3), dailyAssignments: [duty('may-slot', '2026-05-04')] });
			await settle();

			expect(range.taskingFacts.needAction).toBe(1);
			expect(dailyAssignmentsStore.assignments.map(({ id }) => id)).toEqual(['may-slot']);
			expect(asked().at(-1)).toEqual({ ...may, collections: ['events'] });
			expect(mayNeed.eventsStatus).toBe('ready');
			expect(mayNeed.matrixStatus).toBe('ready');
		});

		it('reads the Events again when a read that began before a reread fails', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			reply = () => {};
			const mayNeed = mountNeed(() => ({ ...both(may), events: may }));
			await settle();
			const beforeWrite = reads[1];

			reply = (held) => held.answer(loaded(1));
			expect(await range.reread({ events: april })).toBe('read');
			beforeWrite.fail();
			await settle();

			expect(asked().at(-1)).toEqual({ ...may, collections: ['events'] });
			expect(mayNeed.eventsStatus).toBe('ready');
			expect(mayNeed.matrixStatus).toBe('error');
		});

		it('counts held Events outside the reread as unread, so only a need showing them reads them again', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			mountNeed(() => ({ events: may })).unmount();
			await settle();
			const before = reads.length;

			expect(await range.reread({ events: april })).toBe('read');
			await settle();
			expect(asked().slice(before)).toEqual([{ ...april, collections: ['events'] }]);
			expect(range.holds({ events: may })).toBe(true);

			const mayNeed = mountNeed(() => ({ events: may }));
			await settle();

			expect(mayNeed.eventsStatus).toBe('ready');
			expect(asked().slice(before)).toEqual([
				{ ...april, collections: ['events'] },
				{ ...may, collections: ['events'] }
			]);
		});

		const withEvent = (needAction: number, id: string, startsOn: string) => ({
			projection: {
				...loaded(needAction).projection,
				events: [{ ...projection.events[0], id, startsOn, endsOn: startsOn }]
			}
		});

		it('drops an Events reply sent before a reread that waited for a slot, and reads its days again', async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();
			reply = () => {};
			mountNeed(() => ({ events: may }));
			mountNeed(() => ({ events: june }));
			await settle();
			const [beforeMay, beforeJune] = reads.slice(1);

			const pending = range.reread({ events: april });
			await settle();
			expect(reads).toHaveLength(3);
			beforeMay.answer(withEvent(3, 'before-write', '2026-05-10'));
			await settle();
			reads[3].answer(loaded(1));
			beforeJune.answer(loaded(3));

			expect(await pending).toBe('read');
			await settle();
			expect(range.taskingFacts.needAction).toBe(1);
			expect(range.projection.events.map(({ id }) => id)).not.toContain('before-write');
			expect(asked().slice(4)).toContainEqual({ ...may, collections: ['events'] });
		});

		it('applies every chunk of an Events reread over 366 days', async () => {
			reply = () => {};
			mountCalendar();
			const pending = range.reread({ events: { rangeStart: '2026-01-01', rangeEnd: '2027-06-30' } });
			await settle();

			reads[0].answer(withEvent(1, 'first-chunk', '2026-02-01'));
			reads[1].answer(withEvent(1, 'second-chunk', '2027-02-01'));

			expect(await pending).toBe('read');
			expect(range.projection.events.map(({ id }) => id).sort()).toEqual(['first-chunk', 'second-chunk']);
		});

		it('fails an older Events reread over other days when its days are refused after a newer reread', async () => {
			reply = () => {};
			mountCalendar();
			const older = range.reread({ events: april });
			await settle();
			const beforeWrite = reads[0];

			reply = (held) => held.answer({ projection: { kind: 'failed' } });
			const newer = range.reread({ events: june });
			beforeWrite.answer(loaded(2));

			expect(await newer).toBe('failed');
			expect(await older).toBe('failed');
		});

		it("reads a need's superseded Events again while the read that showed them is still on its way", async () => {
			reply = (held) => held.answer(loaded(2));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();
			reply = () => {};
			const mayNeed = mountNeed(() => ({ events: may }));
			await settle();

			reply = (held) => held.answer(loaded(1));
			expect(await range.reread({ events: april })).toBe('read');
			await settle();

			expect(asked().slice(1)).toEqual([
				{ ...may, collections: ['events'] },
				{ ...april, collections: ['events'] },
				{ ...may, collections: ['events'] }
			]);
			expect(mayNeed.eventsStatus).toBe('ready');
		});

		it('lets an older Events reread wait on a newer one, so its late reply never rolls the facts back', async () => {
			reply = (held) => held.answer(loaded(3));
			mountCalendar();
			mountNeed(() => withEvents);
			await settle();

			reply = () => {};
			const older = range.reread({ events: april });
			const newer = range.reread({ events: april });
			await settle();
			reads[2].answer(loaded(1));
			expect(await newer).toBe('read');
			reads[1].answer(loaded(2));

			expect(await older).toBe('read');
			expect(range.taskingFacts.needAction).toBe(1);
			expect(reads).toHaveLength(3);
		});
	});
});
