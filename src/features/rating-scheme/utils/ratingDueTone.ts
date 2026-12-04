import type { RatingDueStatus } from '../rating-scheme.types';

export interface RatingDueTone {
	text: string;
	rail: string;
	insetRail: string;
}

export const ratingDueTone: Record<RatingDueStatus, RatingDueTone> = {
	current: {
		text: 'text-success-foreground',
		rail: 'bg-success',
		insetRail: 'shadow-[inset_3px_0_0_0_var(--color-success)]'
	},
	'due-60': {
		text: 'text-warning-foreground',
		rail: 'bg-warning',
		insetRail: 'shadow-[inset_3px_0_0_0_var(--color-warning)]'
	},
	'due-30': {
		text: 'text-expiring-foreground',
		rail: 'bg-expiring',
		insetRail: 'shadow-[inset_3px_0_0_0_var(--color-expiring)]'
	},
	overdue: {
		text: 'text-destructive-text',
		rail: 'bg-destructive',
		insetRail: 'shadow-[inset_3px_0_0_0_var(--color-destructive)]'
	},
	completed: {
		text: 'text-muted-foreground',
		rail: 'bg-border',
		insetRail: 'shadow-[inset_3px_0_0_0_var(--color-border)]'
	}
};
