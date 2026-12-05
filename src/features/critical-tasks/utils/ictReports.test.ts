import { describe, expect, it } from 'vitest';
import type { IctTask, PersonnelIctCompletion } from '$features/critical-tasks/criticalTasks.types';
import { buildGroupTree, type Personnel } from '$features/personnel/contracts';
import { NESTED_GROUPS } from '$lib/test-support/nestedGroups';
import { buildIctReportDashboard, buildIctReportDashboardSummary, filterIctReportPersonnel } from './ictReports';

const medic: Personnel = {
	id: 'person-medic',
	rank: 'SGT',
	lastName: 'Smith',
	firstName: 'Jane',
	mos: '68W',
	clinicRole: 'Medic',
	groupId: 'group-alpha',
	groupName: 'Alpha',
	archivedAt: null
};

const infantry: Personnel = {
	...medic,
	id: 'person-infantry',
	lastName: 'Jones',
	firstName: 'Alex',
	mos: '11B',
	groupId: 'group-bravo',
	groupName: 'Bravo'
};

const flatTree = buildGroupTree([
	{ id: 'group-alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 },
	{ id: 'group-bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 }
]);

const medicTask: IctTask = {
	id: 'task-medic',
	taskCode: '181-105-1001',
	title: 'TCCC lane',
	description: null,
	mos: ['68W'],
	expirationMonths: 12,
	sortOrder: 0,
	archivedAt: null,
	createdAt: '2026-04-01T00:00:00Z'
};

const commonTask: IctTask = {
	...medicTask,
	id: 'task-common',
	taskCode: '081-833-0010',
	title: 'Open airway',
	mos: []
};

function completion(overrides: Partial<PersonnelIctCompletion>): PersonnelIctCompletion {
	return {
		id: 'completion-1',
		personnelId: medic.id,
		ictTaskId: medicTask.id,
		completedAt: '2026-04-01',
		validationMethod: 'Demonstration',
		validatedBy: null,
		notes: null,
		loggedBy: 'user-1',
		createdAt: '2026-04-01T00:00:00Z',
		...overrides
	};
}

describe('ictReports', () => {
	it('builds action KPI metrics from readiness snapshots and expiration risk', () => {
		const infantryReady: Personnel = {
			...infantry,
			id: 'person-infantry-ready',
			lastName: 'Ready'
		};
		const infantryRisk: Personnel = {
			...infantry,
			id: 'person-infantry-risk',
			lastName: 'Risk'
		};

		const dashboard = buildIctReportDashboard({
			personnel: [medic, infantryReady, infantryRisk],
			tasks: [medicTask, commonTask],
			completions: [
				completion({ personnelId: medic.id, ictTaskId: medicTask.id, completedAt: '2026-01-15' }),
				completion({
					id: 'completion-old-common',
					personnelId: medic.id,
					ictTaskId: commonTask.id,
					completedAt: '2024-01-01'
				}),
				completion({
					id: 'completion-current-common',
					personnelId: medic.id,
					ictTaskId: commonTask.id,
					completedAt: '2026-02-10'
				}),
				completion({
					id: 'completion-expiring-common',
					personnelId: infantryReady.id,
					ictTaskId: commonTask.id,
					completedAt: '2025-03-25'
				})
			],
			settings: {
				defaultExpirationMonths: 12,
				expiringSoonWarningDays: 60
			},
			asOf: '2026-02-15'
		});

		expect(dashboard.kpis.overallReadiness).toEqual({
			percent: 75,
			deltaPercent: 25,
			readyCount: 3,
			applicableCount: 4
		});
		expect(dashboard.kpis.soldiersBelow70).toEqual({
			count: 1,
			totalApplicable: 3,
			thresholdPercent: 70
		});
		expect(dashboard.kpis.tasksExpiringSoon).toEqual({
			count: 1,
			affectedSoldiers: 1,
			windowDays: 60
		});
		expect(dashboard.kpis.tasksBelowThreshold).toEqual({
			count: 1,
			thresholdPercent: 70
		});
	});

	it('builds a MOS by task-category readiness matrix from persisted task categories', () => {
		const rifleReady: Personnel = {
			...infantry,
			id: 'person-rifle-ready',
			lastName: 'Able'
		};
		const rifleGap: Personnel = {
			...infantry,
			id: 'person-rifle-gap',
			lastName: 'Baker'
		};
		const weaponsTask: IctTask = {
			...commonTask,
			id: 'task-weapons',
			taskCode: '071-326-5703',
			title: 'Engage targets',
			category: 'Weapons',
			mos: ['11B'],
			sortOrder: 0
		};
		const medicalTask: IctTask = {
			...medicTask,
			id: 'task-medical',
			taskCode: '081-68W-1001',
			title: 'Treat hemorrhage',
			category: 'Medical',
			mos: ['68W'],
			sortOrder: 1
		};
		const uncategorizedTask: IctTask = {
			...commonTask,
			id: 'task-uncategorized',
			taskCode: '999-000-0001',
			title: 'Account for equipment',
			category: '   ',
			sortOrder: 2
		};

		const dashboard = buildIctReportDashboard({
			personnel: [rifleReady, rifleGap, medic],
			tasks: [weaponsTask, medicalTask, uncategorizedTask],
			completions: [
				completion({
					id: 'completion-rifle-weapons',
					personnelId: rifleReady.id,
					ictTaskId: weaponsTask.id,
					completedAt: '2026-03-01'
				}),
				completion({
					id: 'completion-medic-medical',
					personnelId: medic.id,
					ictTaskId: medicalTask.id,
					completedAt: '2026-03-01'
				}),
				completion({
					id: 'completion-medic-uncategorized',
					personnelId: medic.id,
					ictTaskId: uncategorizedTask.id,
					completedAt: '2026-03-01'
				})
			],
			settings: {
				defaultExpirationMonths: 12,
				expiringSoonWarningDays: 60
			},
			asOf: '2026-04-15'
		});

		expect(dashboard.readinessMatrix.hasCategorizedTasks).toBe(true);
		expect(
			dashboard.readinessMatrix.categories.map(({ label, isUncategorized }) => ({ label, isUncategorized }))
		).toEqual([
			{ label: 'Weapons', isUncategorized: false },
			{ label: 'Medical', isUncategorized: false },
			{ label: 'Uncategorized', isUncategorized: true }
		]);
		expect(dashboard.readinessMatrix.rows).toEqual([
			{
				mos: '11B',
				personnelCount: 2,
				averageReadinessPercent: 25,
				averageReadyCount: 1,
				averageApplicableCount: 4,
				averageTier: 'danger',
				cells: [
					{
						categoryKey: expect.any(String),
						categoryLabel: 'Weapons',
						readinessPercent: 50,
						readyCount: 1,
						applicableCount: 2,
						tier: 'danger'
					},
					{
						categoryKey: expect.any(String),
						categoryLabel: 'Medical',
						readinessPercent: null,
						readyCount: 0,
						applicableCount: 0,
						tier: 'not-applicable'
					},
					{
						categoryKey: expect.any(String),
						categoryLabel: 'Uncategorized',
						readinessPercent: 0,
						readyCount: 0,
						applicableCount: 2,
						tier: 'danger'
					}
				]
			},
			{
				mos: '68W',
				personnelCount: 1,
				averageReadinessPercent: 100,
				averageReadyCount: 2,
				averageApplicableCount: 2,
				averageTier: 'good',
				cells: [
					{
						categoryKey: expect.any(String),
						categoryLabel: 'Weapons',
						readinessPercent: null,
						readyCount: 0,
						applicableCount: 0,
						tier: 'not-applicable'
					},
					{
						categoryKey: expect.any(String),
						categoryLabel: 'Medical',
						readinessPercent: 100,
						readyCount: 1,
						applicableCount: 1,
						tier: 'good'
					},
					{
						categoryKey: expect.any(String),
						categoryLabel: 'Uncategorized',
						readinessPercent: 100,
						readyCount: 1,
						applicableCount: 1,
						tier: 'good'
					}
				]
			}
		]);
	});

	it('keeps readiness trend snapshots tied to the latest completion available in each month', () => {
		const rapidlyExpiringTask: IctTask = {
			...commonTask,
			id: 'task-rapid-expiration',
			taskCode: '081-000-0200',
			title: 'Rapid expiration drill',
			expirationMonths: 1
		};

		const dashboard = buildIctReportDashboard({
			personnel: [medic],
			tasks: [rapidlyExpiringTask],
			completions: [
				completion({
					id: 'completion-march',
					personnelId: medic.id,
					ictTaskId: rapidlyExpiringTask.id,
					completedAt: '2026-03-15'
				}),
				completion({
					id: 'completion-january',
					personnelId: medic.id,
					ictTaskId: rapidlyExpiringTask.id,
					completedAt: '2026-01-01'
				})
			],
			settings: {
				defaultExpirationMonths: 12,
				expiringSoonWarningDays: 60
			},
			asOf: '2026-04-15'
		});

		const readinessByMonth = Object.fromEntries(
			dashboard.readinessTrend.months.map((month) => [month.month, month.overallReadinessPercent])
		);
		expect(readinessByMonth['2026-01']).toBe(100);
		expect(readinessByMonth['2026-02']).toBe(0);
		expect(readinessByMonth['2026-03']).toBe(100);
		expect(readinessByMonth['2026-04']).toBe(100);
	});

	it('exposes fixed-bin individual readiness distributions by filtered MOS headcount', () => {
		const taskAlpha: IctTask = {
			...commonTask,
			id: 'task-alpha',
			taskCode: '081-000-0101',
			title: 'Stabilize casualty'
		};
		const taskBravo: IctTask = {
			...commonTask,
			id: 'task-bravo',
			taskCode: '081-000-0102',
			title: 'Move casualty'
		};
		const taskCharlie: IctTask = {
			...commonTask,
			id: 'task-charlie',
			taskCode: '081-000-0103',
			title: 'Report casualty'
		};
		const people: Personnel[] = [
			{ ...infantry, id: '11b-ready', lastName: 'Able', mos: '11B', groupId: 'group-alpha', groupName: 'Alpha' },
			{ ...infantry, id: '11b-partial', lastName: 'Baker', mos: '11B', groupId: 'group-alpha', groupName: 'Alpha' },
			{ ...infantry, id: '11b-gap', lastName: 'Charlie', mos: '11B', groupId: 'group-alpha', groupName: 'Alpha' },
			{ ...medic, id: '68w-ready', lastName: 'Delta', mos: '68W', groupId: 'group-alpha', groupName: 'Alpha' },
			{ ...medic, id: '68w-partial', lastName: 'Echo', mos: '68W', groupId: 'group-alpha', groupName: 'Alpha' },
			{ ...infantry, id: '25u-partial', lastName: 'Foxtrot', mos: '25U', groupId: 'group-alpha', groupName: 'Alpha' },
			{ ...infantry, id: '12n-filtered-out', mos: '12N', groupId: 'group-bravo', groupName: 'Bravo' }
		];
		const filteredPersonnel = filterIctReportPersonnel(people, { groupId: 'group-alpha' }, flatTree);

		const dashboard = buildIctReportDashboard({
			personnel: filteredPersonnel,
			tasks: [taskAlpha, taskBravo, taskCharlie],
			completions: [
				completion({ id: '11b-ready-alpha', personnelId: '11b-ready', ictTaskId: taskAlpha.id }),
				completion({ id: '11b-ready-bravo', personnelId: '11b-ready', ictTaskId: taskBravo.id }),
				completion({ id: '11b-ready-charlie', personnelId: '11b-ready', ictTaskId: taskCharlie.id }),
				completion({ id: '11b-partial-alpha', personnelId: '11b-partial', ictTaskId: taskAlpha.id }),
				completion({ id: '11b-partial-bravo', personnelId: '11b-partial', ictTaskId: taskBravo.id }),
				completion({ id: '68w-ready-alpha', personnelId: '68w-ready', ictTaskId: taskAlpha.id }),
				completion({ id: '68w-ready-bravo', personnelId: '68w-ready', ictTaskId: taskBravo.id }),
				completion({ id: '68w-ready-charlie', personnelId: '68w-ready', ictTaskId: taskCharlie.id }),
				completion({ id: '68w-partial-alpha', personnelId: '68w-partial', ictTaskId: taskAlpha.id }),
				completion({ id: '25u-partial-alpha', personnelId: '25u-partial', ictTaskId: taskAlpha.id }),
				completion({ id: '25u-partial-bravo', personnelId: '25u-partial', ictTaskId: taskBravo.id })
			],
			settings: {
				defaultExpirationMonths: 12,
				expiringSoonWarningDays: 60
			},
			asOf: '2026-04-15'
		});

		expect(dashboard.readinessDistribution.defaultMos).toBe('11B');
		expect(dashboard.readinessDistribution.bins).toEqual([
			{ key: '0-20', label: '0-20%', minPercent: 0, maxPercent: 20 },
			{ key: '20-40', label: '20-40%', minPercent: 20, maxPercent: 40 },
			{ key: '40-60', label: '40-60%', minPercent: 40, maxPercent: 60 },
			{ key: '60-80', label: '60-80%', minPercent: 60, maxPercent: 80 },
			{ key: '80-100', label: '80-100%', minPercent: 80, maxPercent: 100 }
		]);
		expect(
			dashboard.readinessDistribution.series.map(({ mos, personnelCount, bins }) => ({
				mos,
				personnelCount,
				counts: bins.map((bin) => bin.soldierCount)
			}))
		).toEqual([
			{ mos: '11B', personnelCount: 3, counts: [1, 0, 0, 1, 1] },
			{ mos: '68W', personnelCount: 2, counts: [0, 1, 0, 0, 1] },
			{ mos: '25U', personnelCount: 1, counts: [0, 0, 0, 1, 0] }
		]);
	});

	it('excludes Soldiers with no applicable ICT tasks from at-risk rows and readiness distribution', () => {
		const signalSoldier: Personnel = {
			...infantry,
			id: 'person-signal',
			firstName: 'Sam',
			lastName: 'Signal',
			mos: '25U'
		};

		const dashboard = buildIctReportDashboard({
			personnel: [medic, signalSoldier],
			tasks: [medicTask],
			completions: [],
			settings: {
				defaultExpirationMonths: 12,
				expiringSoonWarningDays: 60
			},
			asOf: '2026-04-15'
		});

		expect(dashboard.atRiskSoldiers.rows.map((row) => row.personnelId)).toEqual([medic.id]);
		expect(dashboard.kpis.soldiersBelow70.totalApplicable).toBe(1);
		expect(dashboard.readinessDistribution.defaultMos).toBe('68W');
		expect(
			dashboard.readinessDistribution.series.map(({ mos, personnelCount, bins }) => ({
				mos,
				personnelCount,
				counts: bins.map((bin) => bin.soldierCount)
			}))
		).toEqual([{ mos: '68W', personnelCount: 1, counts: [1, 0, 0, 0, 0] }]);
	});

	it('groups the next six months of latest completion expirations by MOS and projects month-6 readiness', () => {
		const longCommonTask: IctTask = {
			...commonTask,
			id: 'task-long-common',
			taskCode: '081-000-0009',
			title: 'Sustain equipment',
			expirationMonths: 12
		};

		const dashboard = buildIctReportDashboard({
			personnel: [medic, infantry],
			tasks: [{ ...commonTask, expirationMonths: null }, { ...medicTask, expirationMonths: 4 }, longCommonTask],
			completions: [
				completion({
					id: 'completion-medic-common',
					personnelId: medic.id,
					ictTaskId: commonTask.id,
					completedAt: '2026-02-20'
				}),
				completion({
					id: 'completion-medic-task',
					personnelId: medic.id,
					ictTaskId: medicTask.id,
					completedAt: '2026-02-01'
				}),
				completion({
					id: 'completion-medic-long',
					personnelId: medic.id,
					ictTaskId: longCommonTask.id,
					completedAt: '2026-01-01'
				}),
				completion({
					id: 'completion-infantry-common-old',
					personnelId: infantry.id,
					ictTaskId: commonTask.id,
					completedAt: '2026-01-15'
				}),
				completion({
					id: 'completion-infantry-common-latest',
					personnelId: infantry.id,
					ictTaskId: commonTask.id,
					completedAt: '2026-04-01'
				})
			],
			settings: {
				defaultExpirationMonths: 3,
				expiringSoonWarningDays: 60
			},
			asOf: '2026-04-15'
		});

		expect(dashboard.expirationCliff.mosSeries).toEqual(['68W', '11B']);
		expect(dashboard.expirationCliff.months).toEqual([
			{
				month: '2026-04',
				label: 'Apr 2026',
				totalExpiringCount: 0,
				mosSegments: [
					{ mos: '68W', expiringCount: 0 },
					{ mos: '11B', expiringCount: 0 }
				]
			},
			{
				month: '2026-05',
				label: 'May 2026',
				totalExpiringCount: 1,
				mosSegments: [
					{ mos: '68W', expiringCount: 1 },
					{ mos: '11B', expiringCount: 0 }
				]
			},
			{
				month: '2026-06',
				label: 'Jun 2026',
				totalExpiringCount: 1,
				mosSegments: [
					{ mos: '68W', expiringCount: 1 },
					{ mos: '11B', expiringCount: 0 }
				]
			},
			{
				month: '2026-07',
				label: 'Jul 2026',
				totalExpiringCount: 1,
				mosSegments: [
					{ mos: '68W', expiringCount: 0 },
					{ mos: '11B', expiringCount: 1 }
				]
			},
			{
				month: '2026-08',
				label: 'Aug 2026',
				totalExpiringCount: 0,
				mosSegments: [
					{ mos: '68W', expiringCount: 0 },
					{ mos: '11B', expiringCount: 0 }
				]
			},
			{
				month: '2026-09',
				label: 'Sep 2026',
				totalExpiringCount: 0,
				mosSegments: [
					{ mos: '68W', expiringCount: 0 },
					{ mos: '11B', expiringCount: 0 }
				]
			}
		]);
		expect(dashboard.expirationCliff.projectedReadinessAtMonth6).toEqual({
			month: '2026-09',
			label: 'Sep 2026',
			readinessPercent: 20,
			readyCount: 1,
			applicableCount: 5
		});
	});
});

describe('ictReports readiness tiers at a rounding edge', () => {
	const settings = { defaultExpirationMonths: 12, expiringSoonWarningDays: 60 };
	const asOf = '2026-04-15';
	const numberedTasks = (prefix: string, count: number, mos: string[]): IctTask[] =>
		Array.from({ length: count }, (_, index) => ({
			...commonTask,
			id: `${prefix}-${index}`,
			taskCode: `${prefix}-${index}`,
			mos
		}));
	const completionsFor = (personnelId: string, tasks: IctTask[]) =>
		tasks.map((task) => completion({ id: `${personnelId}:${task.id}`, personnelId, ictTaskId: task.id }));

	const allMosTasks = numberedTasks('all', 23, []);
	const infantryTasks = numberedTasks('11b', 21, ['11B']);
	const soldierInput = {
		personnel: [medic, infantry],
		tasks: [...allMosTasks, ...infantryTasks],
		completions: [
			...completionsFor(medic.id, allMosTasks.slice(0, 16)),
			...completionsFor(infantry.id, [...allMosTasks, ...infantryTasks].slice(0, 35))
		],
		settings,
		asOf
	};

	it('counts a Soldier at 16 of 23 below the threshold', () => {
		expect(buildIctReportDashboard(soldierInput).kpis.soldiersBelow70.count).toBe(1);
		expect(buildIctReportDashboardSummary(soldierInput).kpis.soldiersBelow70.count).toBe(1);
	});
});

describe('filterIctReportPersonnel on nested Groups', () => {
	const tree = buildGroupTree(NESTED_GROUPS);
	const people = ['platoon', 'squad', 'alpha', 'other-squad', 'other-platoon'].map(
		(groupId): Personnel => ({ ...medic, id: groupId, groupId })
	);
	const ids = (groupId: string) => filterIctReportPersonnel(people, { groupId }, tree).map((person) => person.id);

	it("takes in a platoon's HQ, squads and teams and leaves out the other platoon", () => {
		expect(ids('platoon')).toEqual(['platoon', 'squad', 'alpha', 'other-squad']);
	});
});
