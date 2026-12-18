import type { PersonnelOnboarding } from '$features/onboarding/contracts';
import type { RatingSchemeDueEntry } from '$features/rating-scheme/contracts';
import { isDueSoon, type TrainingStatus } from '$features/training';
import type { DashboardPageSummaryData, DashboardWorkspaceResult } from './contracts';

export type DashboardRecordChange =
	| { list: 'activeOnboardings'; record: PersonnelOnboarding }
	| { list: 'ratingSchemeEntries'; record: RatingSchemeDueEntry }
	| { list: 'awardTrackingAcknowledgedPersonnelIds'; personnelId: string }
	| { list: 'trainingCompletions'; trainingTypeId: string; saved: readonly SavedTrainingStatus[] };

export interface SavedTrainingStatus {
	personnelId: string;
	status: TrainingStatus;
}

export interface DashboardPageUpdates {
	refreshSummary(): void;
	refreshTaskings(): Promise<void>;
	retryTaskings(): void;
	retryAdminAttention(): void;
	putRecord(orgId: string, change: DashboardRecordChange): void;
}

export interface SavedRecordChange {
	change: DashboardRecordChange;
	saveNumber: number;
}

export interface DashboardRecordOverlay {
	base: DashboardWorkspaceResult;
	changes: readonly SavedRecordChange[];
}

export function putDashboardRecord(
	overlay: DashboardRecordOverlay | null,
	base: DashboardWorkspaceResult,
	change: DashboardRecordChange,
	saveNumber: number
): DashboardRecordOverlay {
	return { base, changes: [...(overlay?.base === base ? overlay.changes : []), { change, saveNumber }] };
}

export function retireTrainingCompletions(
	overlay: DashboardRecordOverlay | null,
	readStartedAfterSave: number
): DashboardRecordOverlay | null {
	if (!overlay) return overlay;
	const changes = overlay.changes.filter(
		({ change, saveNumber }) => change.list !== 'trainingCompletions' || saveNumber > readStartedAfterSave
	);
	return changes.length === overlay.changes.length ? overlay : { ...overlay, changes };
}

function upsert<T extends { id: string }>(records: readonly T[], record: T): T[] {
	return records.some((existing) => existing.id === record.id)
		? records.map((existing) => (existing.id === record.id ? record : existing))
		: [...records, record];
}

export function overlayDashboardRecords(
	dashboard: DashboardWorkspaceResult,
	overlay: DashboardRecordOverlay | null
): DashboardWorkspaceResult {
	if (overlay?.base !== dashboard || overlay.changes.length === 0) return dashboard;
	const data = { ...dashboard.data };
	for (const { change } of overlay.changes) {
		switch (change.list) {
			case 'activeOnboardings':
				data.activeOnboardings = upsert(data.activeOnboardings, change.record);
				break;
			case 'ratingSchemeEntries':
				data.ratingSchemeEntries = upsert(data.ratingSchemeEntries, change.record);
				break;
			case 'awardTrackingAcknowledgedPersonnelIds':
				if (!data.awardTrackingAcknowledgedPersonnelIds.includes(change.personnelId))
					data.awardTrackingAcknowledgedPersonnelIds = [
						...data.awardTrackingAcknowledgedPersonnelIds,
						change.personnelId
					];
				break;
			case 'trainingCompletions':
				// overlayDashboardSummary applies these.
				break;
		}
	}
	return { ...dashboard, data };
}

function withoutRecorded(
	training: NonNullable<DashboardPageSummaryData['trainingSummary']>,
	trainingTypeId: string,
	saved: readonly SavedTrainingStatus[]
): NonNullable<DashboardPageSummaryData['trainingSummary']> {
	const statusOf = new Map(saved.map(({ personnelId, status }) => [personnelId, status]));
	const stays = (personnelId: string, onList: (status: TrainingStatus) => boolean) => {
		const status = statusOf.get(personnelId);
		return status === undefined || onList(status);
	};
	const expiredByType = training.expiredByType.flatMap((expired) => {
		if (expired.trainingTypeId !== trainingTypeId) return [expired];
		const personnelIds = expired.personnelIds.filter((id) => stays(id, (status) => status === 'expired'));
		return personnelIds.length > 0 ? [{ ...expired, personnelIds }] : [];
	});
	const dueSoonByType = training.dueSoonByType.flatMap((due) => {
		if (due.trainingTypeId !== trainingTypeId) return [due];
		const people = due.people.filter(({ personnelId }) => stays(personnelId, isDueSoon));
		return people.length > 0 ? [{ ...due, people }] : [];
	});
	return { ...training, expiredByType, dueSoonByType };
}

export function overlayDashboardSummary(
	summary: DashboardPageSummaryData,
	dashboard: DashboardWorkspaceResult,
	overlay: DashboardRecordOverlay | null
): DashboardPageSummaryData {
	if (overlay?.base !== dashboard) return summary;
	const covered = new Set(summary.onboardingPersonnelIds);
	const completions = new Set(summary.onboardingTrainingCompletions);
	let trainingSummary = summary.trainingSummary;
	for (const { change } of overlay.changes) {
		if (change.list === 'trainingCompletions') {
			if (trainingSummary) trainingSummary = withoutRecorded(trainingSummary, change.trainingTypeId, change.saved);
			continue;
		}
		if (change.list !== 'activeOnboardings' || covered.has(change.record.personnelId)) continue;
		for (const step of change.record.steps) {
			if (step.active && step.stepType === 'training' && step.trainingTypeId && step.completed)
				completions.add(`${change.record.personnelId}-${step.trainingTypeId}`);
		}
	}
	return { ...summary, trainingSummary, onboardingTrainingCompletions: [...completions] };
}
