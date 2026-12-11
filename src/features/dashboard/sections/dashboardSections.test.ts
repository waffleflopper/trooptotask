import { describe, expect, it } from 'vitest';
import type { FeatureKey } from '$lib/access/featureSwitches';
import type { Personnel } from '$features/personnel/contracts';
import type { AssignmentType, StatusType } from '$features/calendar/contracts';
import type { TrainingType } from '$features/training/contracts';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { composeDashboardSections } from './dashboardSections';
import { createDashboardAccess, personnelResource } from './dashboardAccess';
import type { DashboardInputs } from './dashboardInputs';
import { DASHBOARD_SECTIONS } from './dashboardSectionRegistry';

const inputs: DashboardInputs = {
	today: '2026-10-19',
	timeZone: 'UTC',
	forecastDays: [],
	personnel: [],
	specialDays: [],
	availability: [],
	statusTypes: [],
	groups: [],
	assignmentTypes: [],
	assignments: [],
	page: {
		orgId: 'org-1',
		orgName: 'Test Unit',
		taskings: { status: 'off' },
		adminAttention: { status: 'off' },
		userId: 'user-1',
		viewerDay: { date: '2026-10-19', timeZone: 'UTC' },
		disabledFeatures: [],
		dashboard: {
			workspaceKey: 'dashboard',
			data: {
				availabilityEntries: [],
				assignmentTypes: [],
				todayAssignments: [],
				range: { rangeStart: '2026-10-17', rangeEnd: '2026-11-03' },
				pinnedGroups: [],
				activeOnboardings: [],
				hasAnyOnboardingTemplate: true,
				ratingSchemeEntries: [],
				personnel: [],
				groups: [],
				statusTypes: [],
				trainingTypes: [],
				lossWarningWindowDays: 180,
				strengthFloorPercent: 80,
				trainingReadinessGoalPercent: 90,
				awardTrackingAcknowledgedPersonnelIds: [],
				specialDays: []
			},
			hydration: {
				orgId: 'org-1',
				confirmedChangesByTab: {},
				personnel: { snapshotKey: 'personnel', items: [] },
				groups: { snapshotKey: 'groups', items: [] },
				statusTypes: { snapshotKey: 'statusTypes', items: [] },
				trainingTypes: { snapshotKey: 'trainingTypes', items: [] },
				pinnedGroups: { snapshotKey: 'pinnedGroups', items: [] },
				availabilityEntries: {
					snapshotKey: 'availability',
					items: [],
					range: { rangeStart: '2026-10-17', rangeEnd: '2026-11-03' }
				},
				calendarAssignments: {
					snapshotKey: 'assignments',
					items: { types: [], assignments: [] },
					range: { rangeStart: '2026-10-17', rangeEnd: '2026-11-03' }
				}
			}
		},
		trainingSummary: null,
		ictlSummary: null,
		summaryState: 'ready',
		onboardingTrainingCompletions: []
	}
};

describe('a viewer without Calendar access', () => {
	const staffDuty = {
		id: 'sd',
		name: 'Staff Duty',
		assignTo: 'personnel',
		showOnCalendar: true,
		exemptPersonnelIds: [],
		sortOrder: 0
	} as unknown as AssignmentType;
	const openDuty: DashboardInputs = {
		...inputs,
		forecastDays: ['2026-10-19', '2026-10-20'],
		personnel: [{ id: 'p1', groupId: null } as Personnel],
		assignmentTypes: [staffDuty]
	};

	function calendarParts(calendar: 'none' | 'view') {
		const access = createDashboardAccess(
			createClientAccess({
				membershipRole: 'member',
				capabilityMap: { ...createCapabilityMap('view'), calendar }
			})
		);
		const parts = composeDashboardSections(DASHBOARD_SECTIONS, openDuty, [], access);
		return {
			onDuty: parts.onDutyBlocks.map((block) => block.id),
			needsYou: parts.needsYou.ranked.map((item) => item.id)
		};
	}

	it('gets no On duty blocks or Unfilled rows, since the server withheld that data', () => {
		expect(calendarParts('none')).toEqual({ onDuty: [], needsYou: [] });
		expect(calendarParts('view')).toEqual({
			onDuty: ['tonight-and-tomorrow', 'taskings-on-track', 'coming-and-going'],
			needsYou: ['unfilled:sd']
		});
	});
});

describe('createDashboardAccess', () => {
	const manageAvailability = POLICY_ACTION_CATALOG.calendar.manageAvailability;

	it('lets a Group-scoped operator act somewhere, but only on people in their groups', () => {
		const access = createDashboardAccess(
			createClientAccess({
				membershipRole: 'member',
				capabilityMap: { ...createCapabilityMap('view'), calendar: 'operate' },
				scopeSet: { kind: 'groups', groupIds: ['alpha'] }
			})
		);

		expect(access.can(manageAvailability)).toBe(true);
		expect(access.can(manageAvailability, personnelResource({ groupId: 'alpha' }))).toBe(true);
		expect(access.can(manageAvailability, personnelResource({ groupId: 'bravo' }))).toBe(false);
		expect(access.can(manageAvailability, personnelResource({ groupId: null }))).toBe(false);
		expect(access.can(POLICY_ACTION_CATALOG.training.recordCompletions)).toBe(false);
	});

	it('denies a view-only member everywhere', () => {
		const access = createDashboardAccess(
			createClientAccess({ membershipRole: 'member', capabilityMap: createCapabilityMap('view') })
		);

		expect(access.can(manageAvailability)).toBe(false);
		expect(access.can(manageAvailability, personnelResource({ groupId: null }))).toBe(false);
	});
});

describe('the Quick add entries', () => {
	const alphaPerson = { id: 'p-alpha', groupId: 'alpha' } as Personnel;
	const bravoPerson = { id: 'p-bravo', groupId: 'bravo' } as Personnel;
	const withTrainingType: DashboardInputs = {
		...inputs,
		personnel: [alphaPerson, bravoPerson],
		statusTypes: [{ id: 'st1' } as StatusType],
		page: {
			...inputs.page,
			dashboard: {
				...inputs.page.dashboard,
				data: { ...inputs.page.dashboard.data, trainingTypes: [{ id: 'tt1' } as TrainingType] }
			}
		}
	};

	function labelsFor(
		viewer: Parameters<typeof createClientAccess>[0],
		loaded = withTrainingType,
		disabled = [] as FeatureKey[]
	) {
		const access = createDashboardAccess(createClientAccess(viewer));
		return composeDashboardSections(DASHBOARD_SECTIONS, loaded, disabled, access).quickAdd.map((entry) => entry.label);
	}

	const member = (lane: 'calendar' | 'training' | 'onboarding', groupIds = ['alpha']) => ({
		membershipRole: 'member' as const,
		capabilityMap: { ...createCapabilityMap('view'), [lane]: 'operate' as const },
		scopeSet: { kind: 'groups' as const, groupIds }
	});

	it('offers each lane operator only their own entry, including a Group-scoped one', () => {
		expect(labelsFor(member('calendar'))).toEqual(['Status', 'Tasking']);
		expect(labelsFor(member('training'))).toEqual(['Training record']);
		expect(labelsFor(member('onboarding'))).toEqual(['Start onboarding']);
	});

	it('hides an entry whose operator has no loaded person to act on, unless they can add the person', () => {
		const onlyBravo = { ...withTrainingType, personnel: [bravoPerson] };
		const nobody = { ...withTrainingType, personnel: [] };

		expect(labelsFor(member('calendar'), onlyBravo)).toEqual(['Tasking']);
		expect(labelsFor(member('training'), onlyBravo)).toEqual([]);
		expect(labelsFor(member('onboarding'), onlyBravo)).toEqual([]);
		expect(labelsFor({ membershipRole: 'owner' }, nobody)).toEqual(['Start onboarding', 'Tasking']);
	});

	it('offers Training record only when a Group-scoped operator has a non-exempt person and type pair', () => {
		const loaded: DashboardInputs = {
			...withTrainingType,
			personnel: [alphaPerson],
			page: {
				...withTrainingType.page,
				dashboard: {
					...withTrainingType.page.dashboard,
					data: {
						...withTrainingType.page.dashboard.data,
						trainingTypes: [{ id: 'sharp', canBeExempted: true, exemptPersonnelIds: ['p-alpha'] } as TrainingType]
					}
				}
			}
		};
		expect(labelsFor(member('training'), loaded)).toEqual([]);
		loaded.page.dashboard.data.trainingTypes[0].exemptPersonnelIds = [];
		expect(labelsFor(member('training'), loaded)).toEqual(['Training record']);
	});

	it('offers a Dashboard viewer nothing', () => {
		expect(labelsFor({ membershipRole: 'member', capabilityMap: createCapabilityMap('view') })).toEqual([]);
	});
});

describe('the Needs you actions', () => {
	const leaving = (id: string, groupId: string) =>
		({ id, rank: 'SPC', lastName: id, firstName: 'Ana', groupId, ets: '2026-11-16' }) as Personnel;
	const loaded: DashboardInputs = {
		...inputs,
		personnel: [leaving('alpha-1', 'alpha'), leaving('bravo-1', 'bravo')],
		page: {
			...inputs.page,
			dashboard: {
				...inputs.page.dashboard,
				data: {
					...inputs.page.dashboard.data,
					ratingSchemeEntries: [
						{
							id: 'e1',
							ratedPersonId: 'alpha-1',
							evalType: 'NCOER',
							ratingPeriodEnd: '2026-10-01',
							workflowStatus: null
						}
					]
				}
			}
		}
	};

	function actionsFor(viewer: Parameters<typeof createClientAccess>[0]) {
		const access = createDashboardAccess(createClientAccess(viewer));
		return composeDashboardSections(DASHBOARD_SECTIONS, loaded, [], access).needsYou.ranked.map((item) => [
			item.id,
			item.action?.label ?? null
		]);
	}

	it('keeps the rows but drops actions the viewer may not take, per person for a Group-scoped operator', () => {
		expect(
			actionsFor({
				membershipRole: 'member',
				capabilityMap: { ...createCapabilityMap('view'), personnel: 'operate' },
				scopeSet: { kind: 'groups', groupIds: ['alpha'] }
			})
		).toEqual([
			['overdue:e1', null],
			['leaving:alpha-1', 'Award started'],
			['leaving:bravo-1', null]
		]);
		expect(actionsFor({ membershipRole: 'member', capabilityMap: createCapabilityMap('view') })).toEqual([
			['overdue:e1', null],
			['leaving:alpha-1', null],
			['leaving:bravo-1', null]
		]);
	});
});
