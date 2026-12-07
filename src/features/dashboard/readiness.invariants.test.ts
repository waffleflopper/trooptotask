import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DashboardPageData } from '$features/dashboard/contracts';
import type { DashboardAccess } from '$features/dashboard/sections/dashboardAccess';
import type { DashboardInputs } from '$features/dashboard/sections/dashboardInputs';
import { evaluationsReadiness, trainingReadiness } from '$features/dashboard/sections/readiness';
import type { Group, Personnel } from '$features/personnel/contracts';
import { getRatingDueStatus, WORKFLOW_STEPS, type RatingSchemeDueEntry } from '$features/rating-scheme/contracts';
import { createQueryPortsContext } from '$features/training/server/trainingPersistence.test-support.server';
import { fetchDashboardTrainingSummary } from '$features/training/index.server';
import { getDelinquentTrainings } from '$features/training/index';
import type { TrainingCompletionFacts, TrainingType } from '$features/training/contracts';
import { parseDate } from '$lib/utils/dates';
import { addDays, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

const TODAY = '2026-10-19';
const everything: DashboardAccess = { can: () => true, isPrivileged: false };
const dateKey = fc
	.integer({ min: toDayNumber('2000-01-01'), max: toDayNumber('2060-12-31') })
	.map((day) => fromDayNumber(day));

type Shares = readonly { label: string; count: number }[];

function soldier(id: string, groupId: string | null): Personnel {
	return {
		id,
		rank: 'SPC',
		lastName: id,
		firstName: 'Pat',
		mos: '68W',
		clinicRole: '',
		groupId,
		groupName: groupId ?? ''
	};
}

function dashboardInputs(loaded: {
	personnel?: Personnel[];
	groups?: Group[];
	trainingSummary?: DashboardPageData['trainingSummary'];
	ratingSchemeEntries?: RatingSchemeDueEntry[];
	goal?: number;
}): DashboardInputs {
	return {
		today: TODAY,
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
			viewerDay: { date: TODAY, timeZone: 'UTC' },
			disabledFeatures: [],
			dashboard: {
				workspaceKey: 'dashboard',
				data: {
					availabilityEntries: [],
					assignmentTypes: [],
					todayAssignments: [],
					range: { rangeStart: TODAY, rangeEnd: TODAY },
					pinnedGroups: [],
					activeOnboardings: [],
					hasAnyOnboardingTemplate: true,
					ratingSchemeEntries: loaded.ratingSchemeEntries ?? [],
					personnel: [],
					groups: [],
					statusTypes: [],
					trainingTypes: [],
					lossWarningWindowDays: 180,
					strengthFloorPercent: 80,
					trainingReadinessGoalPercent: loaded.goal ?? 90,
					awardTrackingAcknowledgedPersonnelIds: [],
					specialDays: []
				},
				hydration: { orgId: 'org-1' } as DashboardPageData['dashboard']['hydration']
			},
			trainingSummary: loaded.trainingSummary ?? null,
			ictlSummary: null,
			summaryFailed: false,
			onboardingTrainingCompletions: []
		}
	} as DashboardInputs;
}

function summaryOf(
	expired: number,
	missing: number,
	groups: { groupId: string | null; delinquent: number }[]
): DashboardPageData['trainingSummary'] {
	return {
		stats: { current: 0, expired: 0, warningOrange: 0, warningYellow: 0, notCompleted: 0, notRequired: 0, total: 0 },
		expiredByType: [],
		dueSoonByType: [],
		expiredPersonnelCount: expired,
		missingPersonnelCount: missing,
		groupDelinquencies: groups.map(({ groupId, delinquent }) => ({
			groupId,
			expiredPersonnelCount: 0,
			delinquentPersonnelCount: delinquent
		}))
	};
}

function readyColumn(inputs: DashboardInputs) {
	const column = trainingReadiness(inputs, everything);
	if (!column || column.state !== 'ready' || column.graphic.kind !== 'shares') throw new Error('no ready column');
	return { ...column, shares: column.graphic.shares };
}

const share = (shares: Shares, label: string) => shares.find((entry) => entry.label === label)!.count;

describe('dashboard training readiness invariants', () => {
	it('PROVEN by exhaustion: for every roster up to 30 Soldiers and every split, the shares are non-negative, sum to the roster and the figure is in 0..100', () => {
		// trainingReadiness (readiness.ts:28) reads only the four summary counts and the roster length. Domain: every
		// total 0..30 and every expired + missing + expiring <= total, which is every summary buildTrainingSummary
		// (trainingSummaryQuery.server.ts:35) can return for one group.
		for (let total = 0; total <= 30; total++) {
			const personnel = Array.from({ length: total }, (_, index) => soldier(`p${index}`, 'g1'));
			for (let expired = 0; expired <= total; expired++) {
				for (let missing = 0; expired + missing <= total; missing++) {
					for (let expiring = 0; expired + missing + expiring <= total; expiring++) {
						const delinquent = expired + missing + expiring;
						const column = readyColumn(
							dashboardInputs({
								personnel,
								trainingSummary: summaryOf(expired, missing, [{ groupId: 'g1', delinquent }])
							})
						);
						const percent = Number(column.figure.replace('%', ''));
						const sum = column.shares.reduce((acc, entry) => acc + entry.count, 0);
						const ok =
							column.shares.every((entry) => entry.count >= 0) &&
							sum === total &&
							share(column.shares, 'expiring') === expiring &&
							percent >= 0 &&
							percent <= 100 &&
							(total === 0 || (percent === 100) === (delinquent === 0));
						if (!ok) expect.fail(`total ${total} e ${expired} m ${missing} x ${expiring}: ${JSON.stringify(column)}`);
					}
				}
			}
		}
	});

	it('PROVEN by exhaustion: the figure tone is good exactly when the shown percent meets the goal (roster 1..50, goal 1..100)', () => {
		for (let total = 1; total <= 50; total++) {
			const personnel = Array.from({ length: total }, (_, index) => soldier(`p${index}`, 'g1'));
			for (let delinquent = 0; delinquent <= total; delinquent++) {
				const trainingSummary = summaryOf(0, 0, [{ groupId: 'g1', delinquent }]);
				for (let goal = 1; goal <= 100; goal++) {
					const column = readyColumn(dashboardInputs({ personnel, trainingSummary, goal }));
					const percent = Number(column.figure.replace('%', ''));
					if ((column.figureTone === 'good') !== percent >= goal) {
						expect.fail(`total ${total} delinquent ${delinquent} goal ${goal}: ${column.figure} ${column.figureTone}`);
					}
				}
			}
		}
	});

	it('the named lowest Group has a percent no higher than any other staffed Group', () => {
		fc.assert(
			fc.property(
				fc.array(fc.record({ size: fc.integer({ min: 1, max: 12 }), late: fc.nat({ max: 12 }) }), {
					minLength: 2,
					maxLength: 5
				}),
				(spec) => {
					const groups = spec.map((_, index) => ({
						id: `g${index}`,
						name: `G${index}`,
						sortOrder: index,
						parentId: null,
						depth: 1 as const
					}));
					const personnel = spec.flatMap(({ size }, g) =>
						Array.from({ length: size }, (_, i) => soldier(`g${g}p${i}`, `g${g}`))
					);
					const delinquency = spec.map(({ size, late }, g) => ({ groupId: `g${g}`, delinquent: Math.min(size, late) }));
					const column = readyColumn(
						dashboardInputs({ personnel, groups, trainingSummary: summaryOf(0, 0, delinquency) })
					);
					const percents = spec.map(({ size }, g) => Math.floor(((size - delinquency[g].delinquent) * 100) / size));
					const match = /(G\d+) is lowest at (\d+)%/.exec(column.note);
					if (Math.min(...percents) === 100) expect(match).toBeNull();
					else {
						expect(match).not.toBeNull();
						expect(Number(match![2])).toBe(percents[Number(match![1].slice(1))]);
						expect(Number(match![2])).toBe(Math.min(...percents));
					}
				}
			)
		);
	});

	it('end to end: the column counts each Soldier once, matching the delinquent list it summarizes', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.uniqueArray(
					fc.record({ id: fc.constantFrom('a', 'b', 'c', 'd', 'e'), groupId: fc.constantFrom('g1', 'g2', null) }),
					{ selector: (p) => p.id, maxLength: 5 }
				),
				fc.uniqueArray(
					fc.record({
						id: fc.constantFrom('t1', 't2', 't3'),
						months: fc.constantFrom(null, 6, 12, 24),
						optional: fc.boolean()
					}),
					{ selector: (t) => t.id, maxLength: 3 }
				),
				fc.array(
					fc.record({
						personnelId: fc.constantFrom('a', 'b', 'c', 'd', 'e'),
						trainingTypeId: fc.constantFrom('t1', 't2', 't3'),
						completionDaysAgo: fc.option(
							// Half the records land in a 12-month cycle's warning windows, where the counts split.
							fc.oneof(fc.integer({ min: 0, max: 800 }), fc.integer({ min: 300, max: 340 })),
							{ nil: null }
						)
					}),
					{ maxLength: 12 }
				),
				dateKey,
				async (people, typeSpecs, rawRecords, asOf) => {
					const personnel = people.map((p) => soldier(p.id, p.groupId));
					const types = typeSpecs.map((t) => trainingType(t.id, t.months, t.optional));
					const records: TrainingCompletionFacts[] = [
						...new Map(rawRecords.map((r) => [`${r.personnelId}-${r.trainingTypeId}`, r])).values()
					].map((r) => ({
						personnelId: r.personnelId,
						trainingTypeId: r.trainingTypeId,
						completionDate: r.completionDaysAgo === null ? null : addDays(asOf, -r.completionDaysAgo),
						expirationDate: null
					}));
					const ctx = createQueryPortsContext();
					ctx.trainingCompletions = {
						listCompletions: async () => [],
						listReadinessCompletions: async () => records
					} as unknown as typeof ctx.trainingCompletions;
					const { trainingSummary } = await fetchDashboardTrainingSummary(ctx, {
						personnel,
						trainingTypes: types,
						onboardingPersonnelIds: [],
						asOf
					});
					const column = readyColumn(dashboardInputs({ personnel, trainingSummary }));

					const delinquent = getDelinquentTrainings(personnel, types, records, { asOf });
					const statusesOf = (id: string) =>
						delinquent.filter((d) => d.person.id === id).map((d) => d.statusInfo.status);
					const expired = personnel.filter((p) => statusesOf(p.id).includes('expired'));
					const missing = personnel.filter(
						(p) => !statusesOf(p.id).includes('expired') && statusesOf(p.id).includes('not-completed')
					);
					const notCurrent = personnel.filter((p) => statusesOf(p.id).some((status) => status !== 'warning-yellow'));
					expect(share(column.shares, 'expired')).toBe(expired.length);
					expect(share(column.shares, 'missing training')).toBe(missing.length);
					expect(share(column.shares, 'current')).toBe(personnel.length - notCurrent.length);
					expect(column.shares.reduce((acc, entry) => acc + entry.count, 0)).toBe(personnel.length);
				}
			),
			{ numRuns: 500 }
		);
	});

	describe('counterexamples', () => {
		it('an empty roster reads 100% of Soldiers current', () => {
			const column = readyColumn(dashboardInputs({ personnel: [], trainingSummary: summaryOf(0, 0, []) }));
			expect(column.figure).toBe('100%');
			expect(column.figureTone).toBe('good');
			expect(column.note.startsWith('Everyone is current.')).toBe(true);
		});
	});
});

describe('dashboard evaluations readiness invariants', () => {
	it('the four shares count every open evaluation once and the figure is the past-thru share', () => {
		fc.assert(
			fc.property(
				fc.array(
					fc.record({
						ratingPeriodEnd: fc.integer({ min: -200, max: 200 }).map((offset) => addDays(TODAY, offset)),
						workflowStatus: fc.constantFrom(null, ...WORKFLOW_STEPS.map((step) => step.value))
					}),
					{ maxLength: 20 }
				),
				(raw) => {
					const entries = raw.map(
						(entry, index): RatingSchemeDueEntry => ({
							id: `e${index}`,
							ratedPersonId: `p${index}`,
							evalType: 'NCOER',
							...entry
						})
					);
					const column = evaluationsReadiness(dashboardInputs({ ratingSchemeEntries: entries }), everything);
					if (!column || column.state !== 'ready' || column.graphic.kind !== 'shares') throw new Error('no column');
					const shares = column.graphic.shares;
					const open = entries.filter((entry) => entry.workflowStatus !== 'completed');
					const overdue = open.filter(
						(entry) => getRatingDueStatus(entry.ratingPeriodEnd, entry.workflowStatus, parseDate(TODAY)) === 'overdue'
					);
					expect(shares.reduce((acc, entry) => acc + entry.count, 0)).toBe(open.length);
					expect(column.figure).toBe(String(overdue.length));
				}
			)
		);
	});
});

function trainingType(id: string, months: number | null, optional: boolean): TrainingType {
	return {
		id,
		name: id,
		description: null,
		expirationMonths: months,
		warningDaysYellow: 60,
		warningDaysOrange: 30,
		appliesToRoles: [],
		appliesToMos: [],
		appliesToRanks: [],
		excludedRoles: [],
		excludedMos: [],
		excludedRanks: [],
		color: '#22c55e',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: optional,
		archivedAt: null
	};
}
