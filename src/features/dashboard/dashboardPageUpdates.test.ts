import { describe, expect, it } from 'vitest';
import type { PersonnelOnboarding } from '$features/onboarding/contracts';
import type { RatingSchemeDueEntry } from '$features/rating-scheme/contracts';
import type { DashboardPageSummaryData, DashboardWorkspaceResult } from './contracts';
import { getProgress } from '$features/onboarding/contracts';
import { projectTrainingSteps } from './read-model/dashboardIndexes';
import type { DashboardRecordChange, DashboardRecordOverlay } from './dashboardPageUpdates';
import { overlayDashboardRecords, overlayDashboardSummary, putDashboardRecord } from './dashboardPageUpdates';

function packet(id: string, personnelId: string): PersonnelOnboarding {
	return {
		id,
		personnelId,
		startedAt: '2026-10-19',
		status: 'in_progress',
		steps: []
	} as unknown as PersonnelOnboarding;
}

function workspace(
	activeOnboardings: PersonnelOnboarding[],
	more: { ratingSchemeEntries?: RatingSchemeDueEntry[]; awardTrackingAcknowledgedPersonnelIds?: string[] } = {}
): DashboardWorkspaceResult {
	return {
		workspaceKey: 'dashboard',
		data: { activeOnboardings, ratingSchemeEntries: [], awardTrackingAcknowledgedPersonnelIds: [], ...more },
		hydration: {}
	} as unknown as DashboardWorkspaceResult;
}

function entry(workflowStatus: RatingSchemeDueEntry['workflowStatus']): RatingSchemeDueEntry {
	return { id: 'e1', ratedPersonId: 'alpha', evalType: 'NCOER', ratingPeriodEnd: '2026-09-30', workflowStatus };
}

function expiredSummary(
	expiredByType: Array<{ trainingTypeId: string; personnelIds: string[] }>
): DashboardPageSummaryData {
	return {
		trainingSummary: {
			stats: { total: 4 },
			expiredByType: expiredByType.map((expired) => ({ ...expired, maxDaysLate: 12 })),
			dueSoonByType: [],
			expiredPersonnelCount: 3,
			missingPersonnelCount: 0,
			groupDelinquencies: []
		},
		ictlSummary: null,
		onboardingTrainingCompletions: [],
		onboardingPersonnelIds: []
	} as unknown as DashboardPageSummaryData;
}

function current(...personnelIds: string[]) {
	return personnelIds.map((personnelId) => ({ personnelId, status: 'current' as const }));
}

function put(
	overlay: DashboardRecordOverlay | null,
	base: DashboardWorkspaceResult,
	change: DashboardRecordChange,
	saveNumber = 1
) {
	return putDashboardRecord(overlay, base, change, saveNumber);
}

describe('the Dashboard record overlay', () => {
	it('preserves completed Training when a newly started packet is projected over a summary without that person', () => {
		const base = workspace([]);
		const started: PersonnelOnboarding = {
			...packet('packet-bravo', 'bravo'),
			steps: [
				{
					id: 'step-sharp',
					onboardingId: 'packet-bravo',
					stepName: 'SHARP',
					stepType: 'training',
					trainingTypeId: 'sharp',
					stages: null,
					sortOrder: 0,
					completed: true,
					currentStage: null,
					notes: [],
					templateStepId: 'template-sharp',
					active: true,
					progressChangedAt: '2026-10-19'
				}
			]
		};
		started.steps.push(
			...['Orientation', 'Paperwork'].map((name, i) => ({
				...started.steps[0],
				id: `step-${i}`,
				stepName: name,
				stepType: 'checkbox' as const,
				trainingTypeId: null,
				completed: false
			}))
		);
		const overlay = put(null, base, { list: 'activeOnboardings', record: started });
		const summary = {
			trainingSummary: {
				stats: {
					total: 2,
					current: 2,
					expired: 0,
					warningOrange: 0,
					warningYellow: 0,
					notCompleted: 0,
					notRequired: 0
				},
				expiredByType: [],
				dueSoonByType: [],
				expiredPersonnelCount: 0,
				missingPersonnelCount: 0,
				groupDelinquencies: []
			},
			ictlSummary: null,
			onboardingTrainingCompletions: [],
			onboardingPersonnelIds: []
		} satisfies DashboardPageSummaryData;
		const overlaid = overlayDashboardRecords(base, overlay).data.activeOnboardings[0];
		const progress = (next: DashboardPageSummaryData) =>
			getProgress(projectTrainingSteps(overlayDashboardSummary(next, base, overlay))(overlaid));
		expect(progress(summary)).toEqual({ completed: 1, total: 3 });
		const stale = { ...summary, onboardingTrainingCompletions: ['alpha-sharp'] };
		expect(overlayDashboardSummary(stale, base, overlay).onboardingTrainingCompletions).toEqual([
			'alpha-sharp',
			'bravo-sharp'
		]);
		expect(progress(stale)).toEqual({ completed: 1, total: 3 });
		const fresh = { ...summary, onboardingPersonnelIds: ['bravo'], onboardingTrainingCompletions: ['bravo-sharp'] };
		expect(progress(fresh)).toEqual({ completed: 1, total: 3 });
		expect(progress({ ...fresh, onboardingTrainingCompletions: [] })).toEqual({ completed: 1, total: 3 });
	});

	it('replaces a saved evaluation and adds an acknowledged award once', () => {
		const base = workspace([], {
			ratingSchemeEntries: [entry(null)],
			awardTrackingAcknowledgedPersonnelIds: ['bravo']
		});
		let overlay = put(null, base, { list: 'ratingSchemeEntries', record: entry('completed') });
		for (let i = 0; i < 2; i++) {
			overlay = put(overlay, base, {
				list: 'awardTrackingAcknowledgedPersonnelIds',
				personnelId: 'alpha'
			});
		}

		const data = overlayDashboardRecords(base, overlay).data;
		expect(data.ratingSchemeEntries).toEqual([entry('completed')]);
		expect(data.awardTrackingAcknowledgedPersonnelIds).toEqual(['bravo', 'alpha']);
	});

	it('takes recorded People off their type in the summary and drops a type once nobody is left', () => {
		const base = workspace([]);
		const summary = expiredSummary([
			{ trainingTypeId: 'cpr', personnelIds: ['okafor', 'brooks', 'liang'] },
			{ trainingTypeId: 'sharp', personnelIds: ['kim'] }
		]);
		let overlay = put(null, base, {
			list: 'trainingCompletions',
			trainingTypeId: 'cpr',
			saved: current('okafor')
		});
		overlay = put(overlay, base, {
			list: 'trainingCompletions',
			trainingTypeId: 'sharp',
			saved: current('kim')
		});

		expect(overlayDashboardSummary(summary, base, overlay).trainingSummary?.expiredByType).toEqual([
			{ trainingTypeId: 'cpr', personnelIds: ['brooks', 'liang'], maxDaysLate: 12 }
		]);
		expect(overlayDashboardRecords(base, overlay).data).toEqual(base.data);
		expect(summary.trainingSummary?.expiredByType.map((expired) => expired.personnelIds)).toEqual([
			['okafor', 'brooks', 'liang'],
			['kim']
		]);
	});

	it('keeps a recorded Person on the list their backdated record still puts them on', () => {
		const base = workspace([]);
		const summary = expiredSummary([{ trainingTypeId: 'cpr', personnelIds: ['okafor', 'brooks'] }]);
		summary.trainingSummary!.dueSoonByType = [
			{ trainingTypeId: 'cpr', people: [{ personnelId: 'kim', daysLeft: 9, status: 'warning-orange' }] }
		];
		const overlay = put(null, base, {
			list: 'trainingCompletions',
			trainingTypeId: 'cpr',
			saved: [
				{ personnelId: 'okafor', status: 'expired' },
				{ personnelId: 'brooks', status: 'warning-yellow' },
				{ personnelId: 'kim', status: 'warning-yellow' }
			]
		});

		const training = overlayDashboardSummary(summary, base, overlay).trainingSummary;
		expect(training?.expiredByType).toEqual([{ trainingTypeId: 'cpr', personnelIds: ['okafor'], maxDaysLate: 12 }]);
		expect(training?.dueSoonByType).toEqual([
			{ trainingTypeId: 'cpr', people: [{ personnelId: 'kim', daysLeft: 9, status: 'warning-orange' }] }
		]);
	});
});
