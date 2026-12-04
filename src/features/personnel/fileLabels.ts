import { formatDayMonth, formatDayMonthYear, localDateIn } from '$lib/utils/dates';

const MEGABYTE = 1024 * 1024;

const TYPE_LABELS: Record<string, string> = {
	'application/pdf': 'PDF',
	'image/jpeg': 'JPG',
	'image/png': 'PNG',
	'image/heic': 'HEIC',
	'image/heif': 'HEIC'
};

export function fileTypeLabel(contentType: string): string {
	return TYPE_LABELS[contentType] ?? (contentType.split('/').pop() ?? contentType).toUpperCase();
}

export function formatFileSize(bytes: number): string {
	if (bytes >= MEGABYTE) return `${(bytes / MEGABYTE).toFixed(1)} MB`;
	if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${bytes} B`;
}

export function formatMegabytes(bytes: number): string {
	return String(Number((bytes / MEGABYTE).toFixed(1)));
}

export function storageCaption(usedBytes: number, capBytes: number): string {
	return `${formatMegabytes(usedBytes)} of ${formatMegabytes(capBytes)} MB`;
}

export function storageFraction(usedBytes: number, capBytes: number): number {
	if (capBytes <= 0) return 1;
	return Math.min(1, Math.max(0, usedBytes / capBytes));
}

export function viewerDay(timestamp: string, timeZone: string): string {
	return localDateIn(timeZone, new Date(timestamp));
}

export function uploadedOn(timestamp: string, timeZone: string, asOf: string): string {
	const day = viewerDay(timestamp, timeZone);
	return day.slice(0, 4) === asOf.slice(0, 4) ? formatDayMonth(day) : formatDayMonthYear(day);
}
