import { nominalRetentionDeletionRun } from '$lib/utils/retentionCutoff';

export interface DeletionCountdown {
	label: string;
	elapsed: number;
	soon: boolean;
}

const DAY = 86_400_000;
const AVERAGE_MONTH_DAYS = 365.25 / 12;
const SOON_DAYS = 30;
const DAYS_LABEL_BELOW = 60;

export function deletionCountdown(archivedAt: string, retentionMonths: number, now: Date): DeletionCountdown {
	const archived = Date.parse(archivedAt);
	const deletes = nominalRetentionDeletionRun(archivedAt, retentionMonths).getTime();
	const daysLeft = Math.ceil((deletes - now.getTime()) / DAY);
	const elapsed = Math.min(1, Math.max(0, (now.getTime() - archived) / (deletes - archived)));
	return { label: countdownLabel(daysLeft), elapsed, soon: daysLeft <= SOON_DAYS };
}

function countdownLabel(daysLeft: number): string {
	if (daysLeft <= 0) return 'Due now';
	if (daysLeft < DAYS_LABEL_BELOW) return `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`;
	return `${Math.round(daysLeft / AVERAGE_MONTH_DAYS)} months`;
}
