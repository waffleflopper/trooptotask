export function formStartFollowsDuty(input: { hasClosedPredecessor: boolean; hasCarriedNumbers: boolean }): boolean {
	return !input.hasClosedPredecessor && !input.hasCarriedNumbers;
}
