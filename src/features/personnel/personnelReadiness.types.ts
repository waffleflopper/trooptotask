import type { ReadinessItemStatus, ReadinessProblemStatus } from '$lib/domain/readinessItem';
import type { LossTriggerType } from './upcomingLoss';

export interface PersonnelLossDate {
	date: string;
	daysRemaining: number;
}

export interface PersonnelLossReadiness {
	windowDays: number | null;
	ets: PersonnelLossDate | null;
	deros: PersonnelLossDate | null;
	inWindow: { trigger: LossTriggerType; date: string; daysRemaining: number; enteredOn: string } | null;
}

export type ReadinessSourceResult<T> = { ok: true; value: T } | { ok: false; off?: true };

export interface AttentionInput {
	training: ReadinessSourceResult<{
		items: Array<{
			typeId: string;
			name: string;
			status: ReadinessItemStatus;
			daysUntilExpiration: number | null;
			expirationDate: string | null;
			cycleMonths: number | null;
			applicability:
				| { kind: 'all' }
				| { kind: 'mos'; mos: string }
				| { kind: 'role'; role: string }
				| { kind: 'rank'; rank: string };
			completion: { completionDate: string | null } | null;
		}>;
	}>;
	criticalTasks: ReadinessSourceResult<{
		items: Array<{
			taskId: string;
			taskCode: string;
			name: string;
			status: ReadinessItemStatus;
			daysUntilExpiration: number | null;
			expirationDate: string | null;
			latest: { completedAt: string; validatedBy: string | null } | null;
		}>;
	}>;
	evaluation: ReadinessSourceResult<{
		entryId: string;
		evalType: string;
		reportTypeLabel: string | null;
		periodEnd: string;
		daysUntilThru: number;
		dueStatus: 'current' | 'due-60' | 'due-30' | 'overdue' | 'completed';
		phase: { label: string };
		rater?: string | null;
	} | null>;
	loss: ReadinessSourceResult<PersonnelLossReadiness>;
	onboarding: ReadinessSourceResult<{ state: 'none' | 'in-progress' | 'complete' }>;
}

export type AttentionSource = keyof AttentionInput;

export type AttentionTarget =
	| { tab: 'readiness'; item: { kind: 'training' | 'critical-task'; id: string } }
	| { tab: 'evals'; entryId: string }
	| { tab: 'data-sheet' };

interface AttentionItemBase {
	id: string;
	title: string;
	detail: string;
	dueDate: string | null;
	daysUntilDue: number | null;
	target: AttentionTarget;
}

export type AttentionItem =
	| (AttentionItemBase & { kind: 'training' | 'critical-task'; status: ReadinessProblemStatus })
	| (AttentionItemBase & { kind: 'evaluation'; status: 'due' })
	| (AttentionItemBase & { kind: 'loss'; status: 'upcoming' });

export type AttentionStatus = AttentionItem['status'];

type Checked<T> = ({ state: 'checked' } & T) | { state: 'failed' } | { state: 'off' };

export interface PersonnelAttention {
	items: AttentionItem[];
	readinessBadge: { count: number; complete: boolean };
	checked: {
		training: Checked<{ currentCount: number }>;
		criticalTasks: Checked<{ currentCount: number; applicableCount: number }>;
		evaluation: Checked<object>;
		loss: Checked<object>;
		onboarding: Checked<{ status: 'none' | 'in-progress' | 'complete' }>;
	};
	failed: AttentionSource[];
}
