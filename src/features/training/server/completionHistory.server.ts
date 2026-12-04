export function historyAllowsClearingExpiration(
	existing: { completionDate: string | null },
	nextCompletionDate: string | null
): boolean {
	return nextCompletionDate !== existing.completionDate;
}
