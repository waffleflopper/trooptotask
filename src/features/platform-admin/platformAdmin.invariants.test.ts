import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	ORGANIZATION_SORT,
	PEOPLE_SORT,
	nextAdminSort,
	parseAdminSort,
	writeAdminSort,
	type AdminSortSpec
} from '$features/platform-admin/adminSort';
import {
	createCreatedSetupResult,
	makeDeps,
	makeStore
} from '$features/platform-admin/server/accessRequestAdministration.test-support.server';
import { sortByTime, type TimelineEntry } from '$features/platform-admin/setupTimeline';

const APP_ORIGIN = 'https://app.trooptotask.test';

function* every<T>(...axes: readonly (readonly T[])[]): Generator<T[]> {
	if (axes.length === 0) {
		yield [];
		return;
	}
	const [head, ...rest] = axes;
	for (const value of head) for (const tail of every(...rest)) yield [value, ...tail];
}

function sortRoundTrips<K extends string>(spec: AdminSortSpec<K>) {
	for (const [key, direction] of every<string>(spec.keys, ['asc', 'desc'])) {
		const sort = { key: key as K, direction: direction as 'asc' | 'desc' };
		const params = new URLSearchParams();
		writeAdminSort(spec, sort, params);
		expect(parseAdminSort(spec, params)).toEqual(sort);
		expect(nextAdminSort(spec, nextAdminSort(spec, sort, sort.key), sort.key)).toEqual(sort);
	}
}

describe('platform admin invariants', () => {
	// adminSort.ts:37-57 keeps the platform admin People and Organizations sort in the URL.
	it('PROVEN by exhaustion: every admin sort survives a URL round trip, and clicking a header twice restores it', () => {
		sortRoundTrips(PEOPLE_SORT);
		sortRoundTrips(ORGANIZATION_SORT);
		fc.assert(
			fc.property(fc.string(), fc.string(), (sort, dir) => {
				const parsed = parseAdminSort(PEOPLE_SORT, new URLSearchParams({ sort, dir }));
				expect(PEOPLE_SORT.keys).toContain(parsed.key);
				expect(['asc', 'desc']).toContain(parsed.direction);
			})
		);
	});

	// accessRequestAdministration.server.ts:560: approval is a compare-and-set on status = 'pending'. A setup link
	// goes out only when the store confirmed this call made the transition, so a second approve cannot send one.
	it('PROVEN by exhaustion: approve sends a setup link only when the pending row was found and this call approved it', async () => {
		const row = { id: 'request-1', email: 'soldier@example.mil', status: 'pending' as const, setup_completed_at: null };
		for (const [found, transition] of every<unknown>([row, null], ['approved', 'not_found'])) {
			let linksIssued = 0;
			const { admin } = makeDeps({
				store: makeStore({
					getPendingAccessRequestForApproval: async () => found as typeof row | null,
					markPendingRequestApproved: async () => transition as 'approved' | 'not_found'
				}),
				setupLinks: {
					async createForAccessRequest() {
						linksIssued++;
						return createCreatedSetupResult();
					}
				}
			});
			const result = await admin.approve({
				accessRequestId: 'request-1',
				actorUserId: 'admin-1',
				publicOrigin: APP_ORIGIN
			});
			const approvedHere = found !== null && transition === 'approved';
			expect(linksIssued).toBe(approvedHere ? 1 : 0);
			if (!approvedHere) expect(result).toEqual({ status: 'already_reviewed' });
		}
	});

	// setupTimeline.ts:97 orders every timeline the platform admin people page shows.
	it('sortByTime is a stable total order: a permutation, sorted by time, ties kept in input order', () => {
		const start = Date.parse('2026-01-01T00:00:00Z');
		const instant = fc.integer({ min: start, max: start + 20 });
		fc.assert(
			fc.property(fc.array(instant, { maxLength: 30 }), (times) => {
				const entries: TimelineEntry[] = times.map((time, index) => ({
					id: String(index),
					at: new Date(time).toISOString(),
					text: '',
					tone: 'done'
				}));
				const sorted = sortByTime(entries);
				expect(sorted.map((entry) => entry.id).toSorted()).toEqual(entries.map((entry) => entry.id).toSorted());
				for (let i = 1; i < sorted.length; i++) {
					const [before, after] = [sorted[i - 1], sorted[i]];
					const order = Date.parse(before.at) - Date.parse(after.at);
					expect(order < 0 || (order === 0 && Number(before.id) < Number(after.id))).toBe(true);
				}
			})
		);
	});
});
