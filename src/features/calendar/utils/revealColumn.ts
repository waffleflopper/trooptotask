const FIT_TOLERANCE_PX = 1;

export interface RevealColumnInput {
	scrollLeft: number;
	clientWidth: number;
	leadingWidth: number;
	columnWidth: number;
	index: number;
}

export function scrollLeftToRevealColumn(input: RevealColumnInput): number | null {
	const { scrollLeft, clientWidth, leadingWidth, columnWidth, index } = input;
	const start = index * columnWidth;
	const visibleEnd = scrollLeft + clientWidth - leadingWidth;
	const fits = start >= scrollLeft - FIT_TOLERANCE_PX && start + columnWidth <= visibleEnd + FIT_TOLERANCE_PX;
	return fits ? null : start;
}
