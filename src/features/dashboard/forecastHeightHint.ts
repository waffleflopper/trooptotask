const HINT_PREFIX = 't2t:dashboard-forecast-height';
const MAX_HEIGHT = 10_000;

export const FORECAST_HEIGHT_VARIABLE = '--dashboard-forecast-height';

const keyFor = (orgSegment: string, showSubGroups: boolean) =>
	`${HINT_PREFIX}:${orgSegment}:${showSubGroups ? 'sub-groups' : 'top-level'}`;

export function readForecastHeight(
	storage: Storage | null,
	orgSegment: string,
	showSubGroups: boolean,
	width: number
): number | null {
	try {
		const stored = /^(\d+)@(\d+)$/.exec(storage?.getItem(keyFor(orgSegment, showSubGroups)) ?? '');
		if (!stored || Number(stored[2]) !== width) return null;
		const height = Number(stored[1]);
		return height > 0 && height <= MAX_HEIGHT ? height : null;
	} catch {
		return null;
	}
}

export function rememberForecastHeight(
	storage: Storage | null,
	orgSegment: string,
	showSubGroups: boolean,
	height: number,
	width: number
) {
	try {
		storage?.setItem(keyFor(orgSegment, showSubGroups), `${Math.ceil(height)}@${width}`);
	} catch {
		return undefined;
	}
}
