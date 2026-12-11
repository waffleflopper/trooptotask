import type { RatingDueStatus } from '../rating-scheme.types';

export interface RatingDueTone {
	text: string;
	rail: string;
}

export const ratingDueTone: Record<RatingDueStatus, RatingDueTone> = {
	current: {
		text: 'text-success-foreground',
		rail: 'bg-success'
	},
	'due-60': {
		text: 'text-warning-foreground',
		rail: 'bg-warning'
	},
	'due-30': {
		text: 'text-expiring-foreground',
		rail: 'bg-expiring'
	},
	overdue: {
		text: 'text-destructive-text',
		rail: 'bg-destructive'
	},
	completed: {
		text: 'text-muted-foreground',
		rail: 'bg-border'
	}
};
