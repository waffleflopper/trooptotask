export function availabilityPercent(available: number, total: number): number {
	return total > 0 ? Math.round((available / total) * 100) : 100;
}

export function isBelowStrengthFloor(available: number, total: number, floorPercent: number): boolean {
	return total > 0 && available * 100 < floorPercent * total;
}

export function highestFlaggedAvailable(total: number, floorPercent: number): number | null {
	for (let available = total; available >= 0; available--) {
		if (isBelowStrengthFloor(available, total, floorPercent)) return available;
	}
	return null;
}
