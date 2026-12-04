import { neverExpires, type TrainingStatusInfo } from './trainingStatus';
import type { PersonnelTraining, TrainingType } from '$features/training/training.types';
import type { TrainingMatrixCurrentMark } from '../contracts';
import { formatDayMonthYear } from '$lib/utils/dates';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthYear(dateOnly: string): string | null {
	const [year, month] = dateOnly.split('-');
	const name = SHORT_MONTHS[Number(month) - 1];
	return year && name ? `${name} ’${year.slice(-2)}` : null;
}

type RenewalKind = Pick<TrainingType, 'expirationMonths' | 'expirationDateOnly'>;

export type RenewalMode = 'months' | 'cardDate' | 'never';

export function renewalMode(type: RenewalKind): RenewalMode {
	return type.expirationDateOnly ? 'cardDate' : neverExpires(type) ? 'never' : 'months';
}

export function getCellDisplayText(
	statusInfo: TrainingStatusInfo,
	training: Pick<PersonnelTraining, 'completionDate'> | undefined,
	type: RenewalKind,
	currentMark: TrainingMatrixCurrentMark = 'date'
): string {
	switch (statusInfo.status) {
		case 'exempt':
			return 'Exempt';
		case 'not-required':
			return '—';
		case 'not-completed':
			return 'No record';
		case 'expired':
			return 'Expired';
		case 'warning-yellow':
		case 'warning-orange':
			return statusInfo.daysUntilExpiration === null ? statusInfo.label : `${statusInfo.daysUntilExpiration}d`;
		case 'current': {
			if (currentMark === 'check') return '✓';
			if (currentMark === 'blank') return '';
			const date = neverExpires(type)
				? training?.completionDate
				: (statusInfo.expirationDate ?? training?.completionDate);
			return (date && formatMonthYear(date)) || statusInfo.label;
		}
	}
}

export function getColumnIntervalLabel(type: RenewalKind): string {
	if (type.expirationDateOnly) return 'Date';
	return type.expirationMonths === null ? 'No expiry' : `${type.expirationMonths} mo`;
}

export function getCellStatusLabel(statusInfo: TrainingStatusInfo): string {
	switch (statusInfo.status) {
		case 'not-completed':
			return 'No record';
		case 'not-required':
			return 'Not required';
		default:
			return statusInfo.label;
	}
}

export interface StatusLine {
	tone: 'danger' | 'warning' | 'muted';
	text: string;
}

export function getStatusLine(statusInfo: TrainingStatusInfo): StatusLine {
	const { status, daysUntilExpiration: days, expirationDate } = statusInfo;
	const until = expirationDate ? formatDayMonthYear(expirationDate) : null;
	const dayCount = Math.abs(days ?? 0);
	const dayLabel = `${dayCount} ${dayCount === 1 ? 'day' : 'days'}`;
	switch (status) {
		case 'expired':
			return { tone: 'danger', text: until ? `Expired ${until} · ${dayLabel} ago` : 'Expired' };
		case 'warning-orange':
		case 'warning-yellow':
			return { tone: 'warning', text: until ? `Expires ${until} · ${dayLabel} left` : `${dayLabel} left` };
		case 'current':
			return { tone: 'muted', text: until ? `Current until ${until}` : 'Current · never expires' };
		case 'not-completed':
			return { tone: 'danger', text: 'No record' };
		case 'not-required':
			return { tone: 'muted', text: 'Not required for this Soldier' };
		case 'exempt':
			return { tone: 'muted', text: 'Exempt' };
	}
}
