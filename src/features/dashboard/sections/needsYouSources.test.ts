import { describe, expect, it } from 'vitest';
import type { AssignmentType } from '$features/calendar/contracts';
import type { PersonnelOnboarding } from '$features/onboarding/contracts';
import type { Personnel } from '$features/personnel/contracts';
import type { RatingSchemeDueEntry } from '$features/rating-scheme/contracts';
import type { ExpiredTrainingType, TrainingDueSoon } from '$features/training/contracts';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import type { DashboardInputs } from './dashboardInputs';
import {
	expiredTraining,
	leavingWithoutAward,
	overdueEvaluations,
	stalledOnboarding,
	unfilledDuty
} from './needsYouSources';

const TODAY = '2026-10-19';
const FORECAST = Array.from({ length: 14 }, (_, index) => fromDayNumber(toDayNumber(TODAY) + index));

function person(id: string, rank: string, lastName: string, firstName: string, groupId: string): Personnel {
	return {
		id,
		slug: `${lastName.toLowerCase()}-${id}`,
		rank,
		lastName,
		firstName,
		mos: '68W',
		clinicRole: '',
		groupId,
		groupName: groupId
	};
}

const alvarez = person('p-alvarez', 'SSG', 'Alvarez', 'Marisol', 'alpha');
const brooks = person('p-brooks', 'PFC', 'Brooks', 'Jalen', 'alpha');
const patel = { ...person('p-patel', 'SPC', 'Patel', 'Ravi', 'bravo'), ets: '2026-11-16' };

const staffDuty: AssignmentType = {
	id: 'staff-duty',
	name: 'Staff Duty',
	shortName: 'SD',
	assignTo: 'personnel',
	color: '#1f6feb',
	poolRules: null,
	weekendMode: 'same',
	excusals: [],
	showOnCalendar: true,
	sortOrder: 0
};

function step(
	id: string,
	overrides: Partial<PersonnelOnboarding['steps'][number]>
): PersonnelOnboarding['steps'][number] {
	return {
		id,
		onboardingId: 'onboarding-brooks',
		stepName: id,
		stepType: 'checkbox',
		trainingTypeId: null,
		stages: null,
		sortOrder: 0,
		completed: false,
		currentStage: null,
		notes: [],
		templateStepId: null,
		active: true,
		progressChangedAt: '2026-10-11T12:00:00Z',
		...overrides
	};
}

const brooksPacket: PersonnelOnboarding = {
	id: 'onboarding-brooks',
	personnelId: 'p-brooks',
	startedAt: '2026-10-11',
	completedAt: null,
	cancelledAt: null,
	status: 'in_progress',
	templateId: null,
	steps: [
		step('step-badge', { stepName: 'Badge', completed: true, sortOrder: 0 }),
		step('step-orders', {
			stepName: 'Orders packet',
			stepType: 'paperwork',
			stages: ['Drafted', 'Submitted'],
			currentStage: 'Submitted',
			sortOrder: 1,
			progressChangedAt: '2026-10-09T12:00:00Z'
		}),
		step('step-gear', { stepName: 'Gear issue', sortOrder: 2 })
	]
};

interface Loaded {
	personnel: readonly Personnel[];
	assignmentTypes?: DashboardInputs['assignmentTypes'];
	assignments?: DashboardInputs['assignments'];
	specialDays?: DashboardInputs['specialDays'];
	ratingSchemeEntries?: RatingSchemeDueEntry[];
	expiredByType?: ExpiredTrainingType[] | null;
	dueSoonByType?: TrainingDueSoon[];
	activeOnboardings?: PersonnelOnboarding[];
	onboardingTrainingCompletions?: string[];
	awardTrackingAcknowledgedPersonnelIds?: string[];
}

function inputs(loaded: Loaded): DashboardInputs {
	const range = { rangeStart: '2026-10-17', rangeEnd: '2026-11-03' };
	return {
		today: TODAY,
		timeZone: 'UTC',
		forecastDays: FORECAST,
		personnel: loaded.personnel,
		availability: [],
		statusTypes: [],
		groups: [],
		specialDays: loaded.specialDays ?? [],
		assignmentTypes: loaded.assignmentTypes ?? [staffDuty],
		assignments: loaded.assignments ?? [],
		page: {
			orgId: 'org-1',
			orgName: 'Test Unit',
			taskings: { status: 'off' },
			adminAttention: { status: 'off' },
			userId: 'user-1',
			viewerDay: { date: TODAY, timeZone: 'UTC' },
			disabledFeatures: [],
			dashboard: {
				workspaceKey: 'dashboard',
				data: {
					availabilityEntries: [],
					specialDays: [],
					assignmentTypes: [staffDuty],
					todayAssignments: [],
					range,
					pinnedGroups: [],
					activeOnboardings: loaded.activeOnboardings ?? [],
					hasAnyOnboardingTemplate: true,
					ratingSchemeEntries: loaded.ratingSchemeEntries ?? [],
					personnel: [...loaded.personnel],
					groups: [],
					statusTypes: [],
					trainingTypes: [
						{
							id: 'sharp',
							name: 'SHARP',
							description: null,
							expirationMonths: 12,
							warningDaysYellow: 60,
							warningDaysOrange: 30,
							appliesToRoles: [],
							appliesToMos: [],
							appliesToRanks: [],
							excludedRoles: [],
							excludedMos: [],
							excludedRanks: [],
							color: '#000000',
							sortOrder: 0,
							expirationDateOnly: false,
							canBeExempted: false,
							exemptPersonnelIds: [],
							isOptional: false,
							archivedAt: null
						}
					],
					lossWarningWindowDays: 180,
					strengthFloorPercent: 80,
					trainingReadinessGoalPercent: 90,
					awardTrackingAcknowledgedPersonnelIds: loaded.awardTrackingAcknowledgedPersonnelIds ?? []
				},
				hydration: {
					orgId: 'org-1',
					confirmedChangesByTab: {},
					personnel: { snapshotKey: 'personnel', items: [] },
					groups: { snapshotKey: 'groups', items: [] },
					statusTypes: { snapshotKey: 'statusTypes', items: [] },
					trainingTypes: { snapshotKey: 'trainingTypes', items: [] },
					pinnedGroups: { snapshotKey: 'pinnedGroups', items: [] },
					availabilityEntries: { snapshotKey: 'availability', items: [], range },
					calendarAssignments: {
						snapshotKey: 'assignments',
						items: { types: [], assignments: [] },
						range
					}
				}
			},
			trainingSummary:
				loaded.expiredByType === null
					? null
					: {
							stats: {
								current: 0,
								warningYellow: 0,
								warningOrange: 0,
								expired: 0,
								notCompleted: 0,
								notRequired: 0,
								total: 0
							},
							expiredByType: loaded.expiredByType ?? [],
							dueSoonByType: loaded.dueSoonByType ?? [],
							expiredPersonnelCount: 0,
							missingPersonnelCount: 0,
							groupDelinquencies: []
						},
			ictlSummary: null,
			summaryState: 'ready',
			onboardingTrainingCompletions: loaded.onboardingTrainingCompletions ?? []
		}
	};
}

describe('unfilledDuty', () => {
	it('leaves out the weekends and Special Days of a roster with No duty on them', () => {
		const open = ['2026-10-23', '2026-10-24', '2026-10-26'];
		const loaded = {
			personnel: [alvarez],
			specialDays: [{ id: 'closure', date: '2026-10-26', name: 'Training holiday', type: 'org-closure' as const }],
			assignments: FORECAST.filter((date) => !open.includes(date)).map((date) => ({
				id: `slot-${date}`,
				date,
				assignmentTypeId: 'staff-duty',
				assigneeId: 'p-alvarez'
			}))
		};

		const noDuty = unfilledDuty(inputs({ ...loaded, assignmentTypes: [{ ...staffDuty, weekendMode: 'none' }] }));
		const everyDay = unfilledDuty(inputs(loaded));

		expect(noDuty.map((row) => [row.title, row.subtitle])).toEqual([['1 Staff Duty day unfilled', 'Fri 23 Oct']]);
		expect(everyDay.map((row) => [row.title, row.subtitle])).toEqual([
			['3 Staff Duty days unfilled', 'Fri 23, Sat 24, Mon 26 Oct']
		]);
	});
});

describe('Group scope', () => {
	it('uses the authorized Rating entries and limits other Person-bound rows to the roster', () => {
		const loaded: Loaded = {
			personnel: [alvarez, brooks],
			ratingSchemeEntries: [
				{
					id: 'eval-alpha',
					ratedPersonId: 'p-alvarez',
					evalType: 'NCOER',
					ratingPeriodEnd: '2026-10-13',
					workflowStatus: null
				}
			],
			expiredByType: [{ trainingTypeId: 'sharp', personnelIds: ['p-brooks', 'p-kim'], maxDaysLate: 4 }],
			activeOnboardings: [{ ...brooksPacket, id: 'onboarding-kim', personnelId: 'p-kim' }]
		};
		const scoped = inputs(loaded);

		expect(overdueEvaluations(scoped).map((row) => row.id)).toEqual(['overdue:eval-alpha']);
		expect(expiredTraining(scoped).map((row) => [row.title, row.subtitle])).toEqual([
			['1 Soldier expired on SHARP', 'Brooks']
		]);
		expect(stalledOnboarding(scoped)).toEqual([]);
		expect(leavingWithoutAward(inputs({ personnel: [alvarez, brooks] }))).toEqual([]);
		expect(leavingWithoutAward(inputs({ personnel: [alvarez, patel] })).map((row) => row.id)).toEqual([
			'leaving:p-patel'
		]);
	});
});
