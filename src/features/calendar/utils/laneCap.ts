export interface LaneEdges {
	top: number;
	bottom: number;
}

/**
 * The height at which a header of date row and lanes is cut, so what is hidden is a lane's lower part and never the gap
 * between two lanes. A cut that lands on a lane's edge looks like the end of the header; a cut through a lane shows there is
 * more. `edges` are the lanes' top and bottom in the header's own pixels. Returns `null` when everything fits under `target`.
 */
export function laneCap(target: number, total: number, edges: readonly LaneEdges[], margin: number): number | null {
	if (total <= target + margin) return null;
	const lane = edges.find((edge) => target >= edge.top && target < edge.bottom);
	if (!lane) return target;
	const onEdge = edges.some((edge) => [edge.top, edge.bottom].some((line) => Math.abs(target - line) < margin));
	return onEdge ? (lane.top + lane.bottom) / 2 : target;
}
