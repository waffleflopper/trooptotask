import { dailyAssignmentsStore } from '$features/calendar/stores/dailyAssignments.svelte';
import {
	calendarAssignmentsSnapshots,
	calendarAvailabilitySnapshots,
	specialDaySnapshots
} from '$features/calendar/webSources.svelte';
import type { CalendarAssignmentsHydrationItems, CalendarRangeData } from '$features/calendar/calendar.types';
import type { AvailabilityEntry, DailyAssignment, SpecialDay } from '$features/calendar/contracts';
import { stillInOrganizationLifetime, type SnapshotRead } from '$lib/stores/core';
import {
	planCalendarRangeReads,
	type CalendarBufferedRange,
	type CalendarRangeCollection,
	type CalendarRangeRequest
} from './calendarRange';

export interface CalendarRangeRead {
	availability: SnapshotRead<AvailabilityEntry[], AvailabilityEntry>;
	specialDays: SnapshotRead<SpecialDay[], SpecialDay>;
	assignments: SnapshotRead<CalendarAssignmentsHydrationItems, DailyAssignment>;
	close(): void;
}

export async function loadCalendarRange(orgId: string, read: CalendarRangeRequest): Promise<CalendarRangeData> {
	const params = new URLSearchParams({
		rangeStart: read.rangeStart,
		rangeEnd: read.rangeEnd,
		collections: read.collections.join(',')
	});
	const response = await fetch(`/org/${orgId}/api/calendar-range?${params.toString()}`);

	if (!response.ok) {
		throw new Error('Failed to load calendar range');
	}

	return response.json() as Promise<CalendarRangeData>;
}

/** Begin before requesting a range so applying it keeps saves and deletes confirmed meanwhile. */
export function beginCalendarRangeRead(): CalendarRangeRead {
	const reads = {
		availability: calendarAvailabilitySnapshots.beginSnapshot(),
		specialDays: specialDaySnapshots.beginSnapshot(),
		assignments: calendarAssignmentsSnapshots.beginSnapshot()
	};
	return {
		...reads,
		close() {
			reads.availability.close();
			reads.specialDays.close();
			reads.assignments.close();
		}
	};
}

/** Applies the named collections of a reply; Special Days travel with assignments. Other collections keep their rows. */
export function mergeCalendarRangeIntoStores(
	orgId: string,
	data: CalendarRangeData,
	read: CalendarRangeRead,
	collections: readonly CalendarRangeCollection[]
): void {
	const range = { rangeStart: data.rangeStart, rangeEnd: data.rangeEnd };
	if (collections.includes('availability') && data.availabilityEntries) {
		read.availability.apply(data.availabilityEntries, orgId, { range });
	}
	if (!collections.includes('assignments')) return;
	if (data.specialDays) read.specialDays.apply(data.specialDays, orgId, { range });
	if (data.dailyAssignments) {
		read.assignments.apply({ types: dailyAssignmentsStore.types, assignments: data.dailyAssignments }, orgId, {
			range
		});
	}
}

export type RereadResult = 'read' | 'failed' | 'abandoned';

export async function rereadAssignments(
	orgId: string,
	range: CalendarBufferedRange,
	{
		isCurrent = () => true,
		loadRange = loadCalendarRange
	}: { isCurrent?: () => boolean; loadRange?: typeof loadCalendarRange } = {}
): Promise<RereadResult> {
	const sameOrganization = stillInOrganizationLifetime();
	const current = () => sameOrganization() && isCurrent();
	const read = beginCalendarRangeRead();
	try {
		const reads = planCalendarRangeReads({}, { assignments: range });
		const rangeDataSets = await Promise.all(reads.map((request) => loadRange(orgId, request)));
		if (!current()) return 'abandoned';
		for (const rangeData of rangeDataSets) mergeCalendarRangeIntoStores(orgId, rangeData, read, ['assignments']);
		return 'read';
	} catch {
		return current() ? 'failed' : 'abandoned';
	} finally {
		read.close();
	}
}
