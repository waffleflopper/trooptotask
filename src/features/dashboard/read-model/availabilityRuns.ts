import type { AvailabilityEntry } from '$features/calendar/contracts';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

export interface AvailabilityRun {
	startDate: string;
	endDate: string;
	first: AvailabilityEntry;
}

export function availabilityRuns(
	entries: readonly AvailabilityEntry[]
): ReadonlyMap<string, readonly AvailabilityRun[]> {
	const byPerson = new Map<string, AvailabilityEntry[]>();
	for (const entry of entries) {
		const own = byPerson.get(entry.personnelId);
		if (own) own.push(entry);
		else byPerson.set(entry.personnelId, [entry]);
	}

	const runs = new Map<string, AvailabilityRun[]>();
	for (const [personnelId, own] of byPerson) {
		own.sort((a, b) => a.startDate.localeCompare(b.startDate) || b.endDate.localeCompare(a.endDate));
		const merged: AvailabilityRun[] = [];
		for (const entry of own) {
			const current = merged[merged.length - 1];
			if (current && toDayNumber(entry.startDate) <= toDayNumber(current.endDate) + 1) {
				if (entry.endDate > current.endDate) current.endDate = entry.endDate;
			} else {
				merged.push({ startDate: entry.startDate, endDate: entry.endDate, first: entry });
			}
		}
		runs.set(personnelId, merged);
	}
	return runs;
}

export function backDate(run: AvailabilityRun): string {
	return fromDayNumber(toDayNumber(run.endDate) + 1);
}

export function runEndsCovering(entries: readonly AvailabilityEntry[], day: string): Map<string, string> {
	const ends = new Map<string, string>();
	for (const [personnelId, runs] of availabilityRuns(entries)) {
		const run = runs.find((candidate) => candidate.startDate <= day && candidate.endDate >= day);
		if (run) ends.set(personnelId, run.endDate);
	}
	return ends;
}
