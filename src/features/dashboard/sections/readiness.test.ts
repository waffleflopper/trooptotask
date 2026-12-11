import { describe, expect, it } from 'vitest';
import type { PersonnelOnboarding } from '$features/onboarding/contracts';
import type { Group, Personnel } from '$features/personnel/contracts';
import type { RatingSchemeDueEntry } from '$features/rating-scheme/contracts';
import type { DashboardIctlSummary, DashboardPageData } from '../contracts';
import type { DashboardInputs } from './dashboardInputs';
import type { DashboardAccess } from './dashboardAccess';
import {
	arrivingAndLeavingReadiness,
	criticalTasksReadiness,
	evaluationsReadiness,
	trainingReadiness
} from './readiness';

const TODAY = '2026-10-19';
const everything: DashboardAccess = { can: () => true, isPrivileged: false };
const only = (...ids: string[]): DashboardAccess => ({
	can: (action) => ids.includes(action.id),
	isPrivileged: false
});

function person(id: string, groupId: string | null, extra: Partial<Personnel> = {}): Personnel {
	return {
		id,
		slug: id,
		rank: 'SPC',
		lastName: id,
		firstName: 'Pat',
		mos: '68W',
		clinicRole: '',
		groupId,
		groupName: groupId ?? '',
		...extra
	};
}

interface Loaded {
	today?: string;
	personnel?: Personnel[];
	groups?: Group[];
	trainingSummary?: DashboardPageData['trainingSummary'];
	ictlSummary?: DashboardIctlSummary | null;
	summaryState?: DashboardPageData['summaryState'];
	ratingSchemeEntries?: Partial<RatingSchemeDueEntry>[];
	activeOnboardings?: Partial<PersonnelOnboarding>[];
	lossWarningWindowDays?: number;
	trainingReadinessGoalPercent?: number;
}

function inputs(loaded: Loaded = {}): DashboardInputs {
	const today = loaded.today ?? TODAY;
	return {
		today,
		timeZone: 'UTC',
		forecastDays: [],
		personnel: loaded.personnel ?? [],
		specialDays: [],
		availability: [],
		statusTypes: [],
		groups: loaded.groups ?? [],
		assignmentTypes: [],
		assignments: [],
		page: {
			orgId: 'org-1',
			orgName: 'Test Unit',
			taskings: { status: 'off' },
			adminAttention: { status: 'off' },
			userId: 'user-1',
			viewerDay: { date: today, timeZone: 'UTC' },
			disabledFeatures: [],
			dashboard: {
				workspaceKey: 'dashboard',
				data: {
					availabilityEntries: [],
					assignmentTypes: [],
					todayAssignments: [],
					range: { rangeStart: today, rangeEnd: today },
					pinnedGroups: [],
					activeOnboardings: (loaded.activeOnboardings ?? []) as PersonnelOnboarding[],
					hasAnyOnboardingTemplate: true,
					ratingSchemeEntries: (loaded.ratingSchemeEntries ?? []) as RatingSchemeDueEntry[],
					personnel: [],
					groups: [],
					statusTypes: [],
					trainingTypes: [],
					lossWarningWindowDays: loaded.lossWarningWindowDays ?? 180,
					strengthFloorPercent: 80,
					trainingReadinessGoalPercent: loaded.trainingReadinessGoalPercent ?? 90,
					awardTrackingAcknowledgedPersonnelIds: [],
					specialDays: []
				},
				hydration: { orgId: 'org-1' } as DashboardPageData['dashboard']['hydration']
			},
			trainingSummary: loaded.trainingSummary ?? null,
			ictlSummary: loaded.ictlSummary ?? null,
			summaryState: loaded.summaryState ?? 'ready',
			onboardingTrainingCompletions: []
		}
	};
}

function trainingSummary(
	expiredPersonnelCount: number,
	groupDelinquencies: { groupId: string | null; expired: number; delinquent: number }[],
	missingPersonnelCount = 0
): DashboardPageData['trainingSummary'] {
	return {
		stats: { current: 0, expired: 0, warningOrange: 0, warningYellow: 0, notCompleted: 0, notRequired: 0, total: 0 },
		expiredByType: [],
		dueSoonByType: [],
		expiredPersonnelCount,
		missingPersonnelCount,
		groupDelinquencies: groupDelinquencies.map(({ groupId, expired, delinquent }) => ({
			groupId,
			expiredPersonnelCount: expired,
			delinquentPersonnelCount: delinquent
		}))
	};
}

describe('trainingReadiness', () => {
	it('counts People, not records, as current, expiring or expired and names the lowest Group', () => {
		const column = trainingReadiness(
			inputs({
				personnel: [person('a1', 'alpha'), person('a2', 'alpha'), person('b1', 'bravo'), person('b2', 'bravo')],
				groups: [
					{ id: 'bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const },
					{ id: 'alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const }
				],
				trainingSummary: trainingSummary(1, [
					{ groupId: 'alpha', expired: 0, delinquent: 1 },
					{ groupId: 'bravo', expired: 1, delinquent: 2 }
				])
			}),
			everything
		);

		expect(column).toEqual({
			id: 'training',
			title: 'Training',
			link: { label: 'Training reports', href: '/org/org-1/training/reports' },
			state: 'ready',
			figure: '25%',
			figureTone: 'critical',
			suffix: 'of Soldiers current',
			graphic: {
				kind: 'shares',
				shares: [
					{ label: 'current', count: 1, tone: 'good' },
					{ label: 'expiring', count: 2, tone: 'warning' },
					{ label: 'missing training', count: 0, tone: 'critical' },
					{ label: 'expired', count: 1, tone: 'critical' }
				]
			},
			note: expect.stringMatching(/^1 Soldier expired and 2 expiring\. Bravo is lowest at 0%\. Goal 90%\. /)
		});
	});

	it('counts People missing required records as not current, apart from expired and expiring', () => {
		const alone = trainingReadiness(
			inputs({
				personnel: [person('p1', null)],
				trainingSummary: trainingSummary(0, [{ groupId: null, expired: 0, delinquent: 1 }], 1)
			}),
			everything
		);
		expect(alone).toMatchObject({
			figure: '0%',
			figureTone: 'critical',
			graphic: {
				kind: 'shares',
				shares: [
					{ label: 'current', count: 0, tone: 'good' },
					{ label: 'expiring', count: 0, tone: 'warning' },
					{ label: 'missing training', count: 1, tone: 'critical' },
					{ label: 'expired', count: 0, tone: 'critical' }
				]
			},
			note: expect.stringMatching(/^1 Soldier missing training\. Goal 90%\. /)
		});

		const mixed = trainingReadiness(
			inputs({
				personnel: Array.from({ length: 6 }, (_, index) => person(`p${index}`, null)),
				trainingSummary: trainingSummary(2, [{ groupId: null, expired: 2, delinquent: 5 }], 2)
			}),
			everything
		);
		expect(mixed).toMatchObject({
			figure: '16%',
			note: expect.stringMatching(/^2 Soldiers expired, 2 missing training and 1 expiring\. Goal 90%\./)
		});
	});

	it('shows no percent and says so when no Soldier is in scope', () => {
		const column = trainingReadiness(inputs({ personnel: [], trainingSummary: trainingSummary(0, []) }), everything);
		expect(column).toMatchObject({
			state: 'ready',
			figure: '—',
			suffix: 'of Soldiers current',
			note: expect.stringMatching(/^No Soldiers in scope\. Goal 90%\. /)
		});
		expect(column).not.toHaveProperty('figureTone', expect.anything());
	});

	it('shows nothing when the summary withholds Training, and its wait or failure only to a viewer who could read it', () => {
		expect(trainingReadiness(inputs(), everything)).toBeNull();
		expect(trainingReadiness(inputs({ summaryState: 'failed' }), only())).toBeNull();
		expect(trainingReadiness(inputs({ summaryState: 'pending' }), only())).toBeNull();
		expect(trainingReadiness(inputs({ summaryState: 'failed' }), only('training.viewRecords'))).toMatchObject({
			id: 'training',
			title: 'Training',
			link: { label: 'Training reports', href: '/org/org-1/training/reports' },
			state: 'failed',
			subject: 'Training currency'
		});
		expect(trainingReadiness(inputs({ summaryState: 'pending' }), only('training.viewRecords'))).toMatchObject({
			state: 'pending'
		});
	});
});

const ictlSummary: DashboardIctlSummary = {
	hasActiveTasks: true,
	overallReadinessPercent: 57,
	overallDeltaPercent: 3,
	readyCount: 57,
	applicableCount: 100,
	soldiersBelowThresholdCount: 15,
	soldiersAtRiskCount: 2,
	soldiersBelowThresholdTotal: 20,
	thresholdPercent: 70,
	expiringSoonCount: 4,
	expiringSoonAffectedSoldiers: 3,
	expiringSoonWindowDays: 30,
	tasksBelowThresholdCount: 6,
	projectedReadinessPercent: 55,
	mosReadiness: [],
	trend: [],
	tasksBelowThreshold: [],
	atRiskSoldiers: []
};

describe('criticalTasksReadiness', () => {
	it('splits the Soldiers with an applicable task into disjoint ready, at-risk and below-threshold shares', () => {
		expect(criticalTasksReadiness(inputs({ ictlSummary }), everything)).toEqual({
			id: 'critical-tasks',
			title: 'Critical tasks',
			link: { label: 'Critical tasks', href: '/org/org-1/critical-tasks' },
			state: 'ready',
			figure: '57%',
			suffix: 'ready',
			trend: 3,
			graphic: {
				kind: 'shares',
				shares: [
					{ label: 'ready', count: 3, tone: 'good' },
					{ label: 'at risk', count: 2, tone: 'warning' },
					{ label: 'below 70%', count: 15, tone: 'critical' }
				]
			},
			note: '15 of 20 Soldiers below the 70% threshold; 4 tasks lapse within 30 days.'
		});
	});

	it('shows nothing without the CT summary, and the failure only to a viewer who could read it', () => {
		expect(criticalTasksReadiness(inputs(), everything)).toBeNull();
		expect(criticalTasksReadiness(inputs({ summaryState: 'pending' }), only('training.viewRecords'))).toBeNull();
		expect(
			criticalTasksReadiness(inputs({ summaryState: 'pending' }), only('criticalTasks.viewReadiness'))
		).toMatchObject({
			state: 'pending'
		});
		expect(
			criticalTasksReadiness(inputs({ summaryState: 'failed' }), only('criticalTasks.viewReadiness'))
		).toMatchObject({
			state: 'failed',
			subject: 'Critical Tasks readiness'
		});
	});
});

describe('evaluationsReadiness', () => {
	it('counts an evaluation due in 45 days as thru in 31 to 60 days and one due in 20 days as thru in 30 days', () => {
		const ratingSchemeEntries = [
			{ ratingPeriodEnd: '2026-12-03', workflowStatus: null },
			{ ratingPeriodEnd: '2026-11-08', workflowStatus: null }
		] as Partial<RatingSchemeDueEntry>[];

		expect(evaluationsReadiness(inputs({ today: '2026-10-19', ratingSchemeEntries }), everything)).toMatchObject({
			figure: '0',
			graphic: {
				kind: 'shares',
				shares: [
					{ label: 'past thru', count: 0, tone: 'critical' },
					{ label: 'thru in 30 days', count: 1, tone: 'warning' },
					{ label: 'thru in 31 to 60 days', count: 1, tone: 'warning' },
					{ label: 'current', count: 0, tone: 'good' }
				]
			}
		});
	});

	it('shows nothing to a viewer who cannot read rating entries', () => {
		expect(evaluationsReadiness(inputs(), only('training.viewRecords'))).toBeNull();
	});
});

describe('arrivingAndLeavingReadiness', () => {
	it('leaves onboarding out for a viewer who cannot see it', () => {
		expect(arrivingAndLeavingReadiness(inputs({ lossWarningWindowDays: 100 }), only())).toMatchObject({
			link: { label: 'Personnel', href: '/org/org-1/personnel' },
			figure: '0',
			note: 'No one leaves in the next 100 days.'
		});
		expect(arrivingAndLeavingReadiness(inputs({ lossWarningWindowDays: 100 }), everything)).toMatchObject({
			note: 'No one leaves in the next 100 days. No one in onboarding.'
		});
	});
});
