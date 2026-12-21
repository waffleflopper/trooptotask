import { itemOffsets, visibleRange } from '$lib/components/ui/virtual-list';
import type { OperationalMatrixRow, OperationalMatrixRowGroup } from './matrix-types.js';

export type VirtualMatrixItem<Row extends OperationalMatrixRow = OperationalMatrixRow> =
	| {
			kind: 'group';
			key: string;
			group: OperationalMatrixRowGroup;
			height: number;
	  }
	| {
			kind: 'row';
			key: string;
			row: Row;
			height: number;
	  };

export type PositionedVirtualMatrixItem<Row extends OperationalMatrixRow = OperationalMatrixRow> =
	VirtualMatrixItem<Row> & {
		top: number;
		virtualIndex: number;
		gapBefore: number;
	};

export interface VirtualMatrixWindow<Row extends OperationalMatrixRow = OperationalMatrixRow> {
	visibleItems: PositionedVirtualMatrixItem<Row>[];
	topSpacerHeight: number;
	bottomSpacerHeight: number;
	totalHeight: number;
}

interface VirtualMatrixWindowInput {
	scrollTop: number;
	viewportHeight: number;
	overscanPx: number;
	pinnedKey?: string | null;
}

export function buildVirtualMatrixWindow<Row extends OperationalMatrixRow>(
	items: VirtualMatrixItem<Row>[],
	input: VirtualMatrixWindowInput
): VirtualMatrixWindow<Row> {
	const offsets = itemOffsets(items.map((item) => item.height));
	const { start, end, totalHeight } = visibleRange(offsets, input);
	const indices = Array.from({ length: end - start }, (_, index) => start + index);
	const pinned = input.pinnedKey == null ? -1 : items.findIndex((item) => item.key === input.pinnedKey);
	if (pinned >= 0 && pinned < start) indices.unshift(pinned);
	if (pinned >= end) indices.push(pinned);
	if (indices.length === 0) {
		return { visibleItems: [], topSpacerHeight: totalHeight, bottomSpacerHeight: 0, totalHeight };
	}
	const first = indices[0];
	const last = indices[indices.length - 1];
	return {
		visibleItems: indices.map((index, position) => ({
			...items[index],
			top: offsets[index],
			virtualIndex: index + 1,
			gapBefore: position === 0 ? 0 : offsets[index] - offsets[indices[position - 1] + 1]
		})),
		topSpacerHeight: offsets[first],
		bottomSpacerHeight: totalHeight - offsets[last + 1],
		totalHeight
	};
}

/** A place in a windowed list: the item at the top of the view, and how far into it the view starts. */
export interface ScrollAnchor {
	key: string;
	offset: number;
}

type SizedItem = { key: string; height: number };

export function anchorAt(items: readonly SizedItem[], scrollTop: number): ScrollAnchor | null {
	const offsets = itemOffsets(items.map((item) => item.height));
	const { start } = visibleRange(offsets, { scrollTop, viewportHeight: 0, overscanPx: 0 });
	return start < items.length ? { key: items[start].key, offset: Math.max(0, scrollTop) - offsets[start] } : null;
}

/** Where the same place sits once the items have new heights, or null when its item is gone. */
export function scrollTopAt(items: readonly SizedItem[], anchor: ScrollAnchor): number | null {
	const index = items.findIndex((item) => item.key === anchor.key);
	if (index < 0) return null;
	const top = itemOffsets(items.map((item) => item.height))[index];
	return top + Math.min(anchor.offset, Math.max(0, items[index].height - 1));
}
