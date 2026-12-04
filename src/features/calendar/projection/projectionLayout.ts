import { toDayNumber, type DayNumber } from '$lib/utils/dayNumber';

export interface IndexedSpan<T> {
	item: T;
	start: number;
	end: number;
}

export function indexSpan<T extends { startsOn: string; endsOn: string }>(
	item: T,
	firstVisible: DayNumber
): IndexedSpan<T> {
	return { item, start: toDayNumber(item.startsOn) - firstVisible, end: toDayNumber(item.endsOn) - firstVisible };
}

export interface PackedRun<T> {
	item: T;
	row: number;
	start: number;
	end: number;
	continuesBefore: boolean;
	continuesAfter: boolean;
}

export interface RowPacking<T> {
	runs: PackedRun<T>[];
	overflow: T[];
}

export function packRows<T>(spans: readonly IndexedSpan<T>[], rows: number, days: number): RowPacking<T> {
	const placed: PackedRun<T>[][] = Array.from({ length: rows }, () => []);
	const overflow: T[] = [];
	for (const span of spans) {
		const start = Math.max(0, span.start);
		const end = Math.min(days - 1, span.end);
		if (end < start) continue;
		const row = placed.findIndex((runs) => runs.every((run) => run.end < start || run.start > end));
		if (row === -1) {
			overflow.push(span.item);
			continue;
		}
		placed[row].push({
			item: span.item,
			row,
			start,
			end,
			continuesBefore: span.start < start,
			continuesAfter: span.end > end
		});
	}
	return { runs: placed.flat().sort((a, b) => a.row - b.row || a.start - b.start), overflow };
}
