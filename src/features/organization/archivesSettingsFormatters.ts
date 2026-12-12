export function formatRosterDate(dateStr: string, timeZone: string): string {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		day: '2-digit',
		month: 'short',
		year: '2-digit'
	}).formatToParts(new Date(dateStr));
	const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
	return `${part('day')} ${part('month').toUpperCase()} ${part('year')}`;
}

export function pluralize(label: string, count: number): string {
	return count === 1 ? label : `${label}s`;
}
