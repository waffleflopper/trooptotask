export const ONE_DAY_LABEL_LENGTH = 3;

function firstCodePoints(value: string, count: number): string {
	return [...value].slice(0, count).join('');
}

export function suggestOneDayLabel(name: string): string {
	const alphanumeric = name.replace(/[^\p{L}\p{N}]/gu, '');
	return firstCodePoints(firstCodePoints(alphanumeric, ONE_DAY_LABEL_LENGTH).toUpperCase(), ONE_DAY_LABEL_LENGTH);
}

export function oneDayLabel(status: { readonly name: string; readonly shortLabel: string | null }): string {
	return status.shortLabel ?? suggestOneDayLabel(status.name);
}

export function normalizeShortLabel(value: string): string | null {
	const trimmed = value.trim();
	return trimmed === '' ? null : trimmed.toUpperCase();
}

export function fitsOneDayLabel(value: string): boolean {
	return [...value].length <= ONE_DAY_LABEL_LENGTH;
}
