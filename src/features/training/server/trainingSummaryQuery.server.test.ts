import { describe, it, expect } from 'vitest';
import { trainingProvider } from './test-support/trainingProvider.server';
import { createSupabaseTrainingCompletionPersistence } from './trainingCompletionPersistence.server';
import {
	createInMemoryDataStore,
	createQueryPortsContext
} from '$features/training/server/trainingPersistence.test-support.server';
import { fetchDashboardTrainingSummary } from './trainingSummaryQuery.server';
import type { Personnel } from '$features/personnel/contracts';
import { formatToday } from '$lib/utils/dates';

const ORG = 'test-org';

function buildCtx() {
	return createQueryPortsContext();
}

function makeTrainingType(id: string, name = 'CPR') {
	return {
		id,
		name,
		description: null,
		expirationMonths: 12,
		warningDaysYellow: 60,
		warningDaysOrange: 30,
		appliesToRoles: [] as string[],
		appliesToMos: [] as string[],
		appliesToRanks: [] as string[],
		excludedRoles: [] as string[],
		excludedMos: [] as string[],
		excludedRanks: [] as string[],
		color: '#0f0',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [] as string[],
		isOptional: false,
		archivedAt: null
	};
}

function completedForExpiry(expiry: string | null | undefined): string {
	return expiry ? `${Number(expiry.slice(0, 4)) - 1}${expiry.slice(4)}` : '2025-09-29';
}

describe('Dashboard Training summary', () => {
	it('denies summary reads without Training view capability', async () => {
		const ctx = createQueryPortsContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'none',
					personnel: 'none',
					training: 'none',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				}
			}
		});

		await expect(
			fetchDashboardTrainingSummary(ctx, {
				onboardingPersonnelIds: [],
				asOf: formatToday(),
				personnel: [{ id: 'p1', rank: 'SGT', lastName: 'Smith', firstName: 'John', groupId: 'g1' }] as never[],
				trainingTypes: [makeTrainingType('tt1')] as never[]
			})
		).rejects.toMatchObject({ status: 403 });
	});
});

describe('fetchDashboardTrainingSummary', () => {
	it('limits readiness facts to the visible population while preserving every onboarding completion key', async () => {
		const ctx = buildCtx();
		const provider = trainingProvider({
			personnel_trainings: [
				{
					id: 'active',
					organization_id: ORG,
					personnel_id: 'p1',
					training_type_id: 'required',
					completion_date: '2024-01-01',
					expiration_date: '2025-01-01',
					notes: 'private',
					certificate_url: 'private.pdf'
				},
				{
					id: 'archived-packet',
					organization_id: ORG,
					personnel_id: 'archived',
					training_type_id: 'old-optional',
					completion_date: null,
					expiration_date: null,
					notes: 'private'
				},
				{
					id: 'unrequested',
					organization_id: ORG,
					personnel_id: 'other',
					training_type_id: 'required',
					completion_date: null,
					expiration_date: null
				}
			]
		});
		ctx.trainingCompletions = createSupabaseTrainingCompletionPersistence(provider.client, ORG);
		const result = await fetchDashboardTrainingSummary(ctx, {
			personnel: [{ id: 'p1', rank: 'SGT', lastName: 'Smith', firstName: 'John', groupId: 'g1' }] as Personnel[],
			trainingTypes: [makeTrainingType('required')],
			onboardingPersonnelIds: ['archived'],
			asOf: '2026-09-29'
		});
		expect(result.trainingSummary).toMatchObject({
			current: 0,
			expired: 1,
			missing: 0,
			dueSoonCount: 0,
			dueSoonPersonnelCount: 0,
			byGroup: [{ groupId: 'g1', current: 0, applicable: 1 }]
		});
		expect(result.onboardingTrainingCompletions).toEqual(new Set(['archived-old-optional']));
		expect(provider.state.readResponses.flatMap((response) => response.rows)).toEqual([
			{
				id: 'active',
				personnel_id: 'p1',
				training_type_id: 'required',
				completion_date: '2024-01-01',
				expiration_date: '2025-01-01'
			},
			{
				id: 'archived-packet',
				personnel_id: 'archived',
				training_type_id: 'old-optional',
				completion_date: null,
				expiration_date: null
			}
		]);
	});
});

describe('Dashboard Training viewer day', () => {
	it('judges currency on the given day, so a record expiring that day is not yet expired', async () => {
		const ctx = buildCtx();
		(ctx.store as ReturnType<typeof createInMemoryDataStore>).seed('personnel_trainings', [
			{
				id: 'completion-1',
				organization_id: ORG,
				personnel_id: 'p1',
				training_type_id: 'tt1',
				completion_date: '2025-10-14',
				expiration_date: '2026-10-14',
				notes: null,
				certificate_url: null
			}
		]);
		const summaryOn = async (asOf: string) =>
			(
				await fetchDashboardTrainingSummary(ctx, {
					personnel: [{ id: 'p1', rank: 'SGT', lastName: 'Smith', firstName: 'John', groupId: 'g1' }] as never[],
					trainingTypes: [makeTrainingType('tt1')],
					onboardingPersonnelIds: [],
					asOf
				})
			).trainingSummary;

		expect(await summaryOn('2026-10-14')).toMatchObject({ current: 1, expired: 0, dueSoonCount: 1 });
		expect(await summaryOn('2026-10-15')).toMatchObject({ current: 0, expired: 1, dueSoonCount: 0 });
	});
});

describe('Dashboard Training by group', () => {
	it('includes unassigned requirements in overall totals and counts only direct assignments by group ID', async () => {
		const ctx = buildCtx();
		const store = ctx.store as ReturnType<typeof createInMemoryDataStore>;
		const personnel: Personnel[] = [
			['able', 'alpha'],
			['baker', 'bravo'],
			['unassigned', null],
			['current', 'other']
		].map(([id, groupId]) => ({
			id: id!,
			groupId,
			groupName: 'Same group name',
			rank: 'SGT',
			lastName: 'Same',
			firstName: 'Name',
			mos: '68W',
			clinicRole: 'Medic'
		}));
		const trainingTypes = [makeTrainingType('required'), makeTrainingType('second')];
		store.seed(
			'personnel_trainings',
			[
				['able', 'required', '2026-10-14'],
				['able', 'second', '2026-10-15'],
				['baker', 'required', '2025-01-01'],
				['baker', 'second', '2025-01-01'],
				['unassigned', 'required', '2025-01-01'],
				['current', 'required', '2027-09-29'],
				['current', 'second', '2027-09-29']
			].map(([personnelId, typeId, expiry], index) => ({
				id: `completion-${index}`,
				organization_id: ORG,
				personnel_id: personnelId,
				training_type_id: typeId,
				completion_date: completedForExpiry(expiry),
				expiration_date: null,
				notes: null,
				certificate_url: null
			}))
		);

		const input = { personnel, trainingTypes, onboardingPersonnelIds: [], asOf: '2026-09-29' };
		const { trainingSummary: summary } = await fetchDashboardTrainingSummary(ctx, input);
		expect(summary).toMatchObject({
			current: 4,
			expired: 3,
			missing: 1,
			dueSoonCount: 2,
			dueSoonPersonnelCount: 1
		});
		expect(summary.byGroup).toEqual(
			expect.arrayContaining([
				{ groupId: 'alpha', current: 2, applicable: 2 },
				{ groupId: 'bravo', current: 0, applicable: 2 },
				{ groupId: 'other', current: 2, applicable: 2 }
			])
		);
		expect(summary.byGroup).toHaveLength(3);
		const { trainingSummary: scoped } = await fetchDashboardTrainingSummary(ctx, {
			...input,
			options: { groupId: 'bravo' }
		});
		expect(scoped).toMatchObject({
			current: 0,
			expired: 2,
			missing: 0,
			dueSoonCount: 0,
			dueSoonPersonnelCount: 0,
			byGroup: [{ groupId: 'bravo', current: 0, applicable: 2 }]
		});
	});
});

describe('Dashboard expired Training by type', () => {
	it('lists every expired Person per type with the oldest lateness', async () => {
		const ctx = buildCtx();
		(ctx.store as ReturnType<typeof createInMemoryDataStore>).seed(
			'personnel_trainings',
			[
				['able', 'required', '2026-09-19'],
				['baker', 'required', '2026-09-24'],
				['baker', 'second', '2026-09-28'],
				['unassigned', 'required', '2026-10-10']
			].map(([personnelId, typeId, expiry], index) => ({
				id: `completion-${index}`,
				organization_id: ORG,
				personnel_id: personnelId,
				training_type_id: typeId,
				completion_date: completedForExpiry(expiry),
				expiration_date: null,
				notes: null,
				certificate_url: null
			}))
		);
		const personnel = ['able', 'baker', 'unassigned'].map((id) => ({
			id,
			groupId: null,
			rank: 'SGT',
			lastName: id,
			firstName: 'Name'
		})) as never[];

		const { trainingSummary } = await fetchDashboardTrainingSummary(ctx, {
			personnel,
			trainingTypes: [makeTrainingType('required'), makeTrainingType('second')],
			onboardingPersonnelIds: [],
			asOf: '2026-09-29'
		});

		expect(trainingSummary.expiredByType).toEqual([
			{ trainingTypeId: 'required', personnelIds: ['able', 'baker'], maxDaysLate: 10 },
			{ trainingTypeId: 'second', personnelIds: ['baker'], maxDaysLate: 1 }
		]);
	});
});

describe('Dashboard missing required Training', () => {
	it('counts every missing requirement even when the same person has expired training', async () => {
		const ctx = buildCtx();
		(ctx.store as ReturnType<typeof createInMemoryDataStore>).seed(
			'personnel_trainings',
			[
				['both', 'annual', '2026-01-01'],
				['done', 'annual', '2027-09-29'],
				['done', 'lifetime', null]
			].map(([personnelId, typeId, expiry], index) => ({
				id: `completion-${index}`,
				organization_id: ORG,
				personnel_id: personnelId,
				training_type_id: typeId,
				completion_date: completedForExpiry(expiry),
				expiration_date: null,
				notes: null,
				certificate_url: null
			}))
		);
		const personnel = [
			['empty', 'alpha'],
			['both', 'alpha'],
			['done', 'bravo']
		].map(([id, groupId]) => ({ id, groupId, rank: 'SGT', lastName: id, firstName: 'Pat' })) as never[];
		const trainingTypes = [
			makeTrainingType('annual'),
			{ ...makeTrainingType('lifetime'), expirationMonths: null },
			{ ...makeTrainingType('optional'), isOptional: true },
			{ ...makeTrainingType('colonels'), appliesToRanks: ['COL'] },
			{ ...makeTrainingType('exempted'), canBeExempted: true, exemptPersonnelIds: ['empty', 'both', 'done'] }
		];

		const { trainingSummary } = await fetchDashboardTrainingSummary(ctx, {
			personnel,
			trainingTypes,
			onboardingPersonnelIds: [],
			asOf: '2026-09-29'
		});

		expect(trainingSummary).toMatchObject({ current: 2, expired: 1, missing: 3 });
		expect(trainingSummary.byGroup).toEqual([
			{ groupId: 'alpha', current: 0, applicable: 4 },
			{ groupId: 'bravo', current: 2, applicable: 2 }
		]);
	});
});

describe('Dashboard Training summary with optional training', () => {
	it('leaves a Person whose only lapsed or expiring record is optional or not applicable out of every count', async () => {
		const ctx = buildCtx();
		(ctx.store as ReturnType<typeof createInMemoryDataStore>).seed(
			'personnel_trainings',
			[
				['optional', '2025-01-01'],
				['colonels', '2025-01-01'],
				['optional-soon', completedForExpiry('2026-10-09')]
			].map(([typeId, completionDate], index) => ({
				id: `completion-${index}`,
				organization_id: ORG,
				personnel_id: 'p1',
				training_type_id: typeId,
				completion_date: completionDate,
				expiration_date: null,
				notes: null,
				certificate_url: null
			}))
		);
		const personnel = [{ id: 'p1', groupId: 'alpha', rank: 'SGT', lastName: 'p1', firstName: 'Pat' }] as never[];

		const { trainingSummary } = await fetchDashboardTrainingSummary(ctx, {
			personnel,
			trainingTypes: [
				{ ...makeTrainingType('optional'), isOptional: true },
				{ ...makeTrainingType('optional-soon'), isOptional: true },
				{ ...makeTrainingType('colonels'), appliesToRanks: ['COL'] }
			],
			onboardingPersonnelIds: [],
			asOf: '2026-09-29'
		});

		expect(trainingSummary).toMatchObject({
			current: 0,
			expired: 0,
			missing: 0,
			dueSoonCount: 0,
			dueSoonPersonnelCount: 0,
			byGroup: [],
			expiredByType: [],
			dueSoonByType: []
		});
	});
});

describe('Dashboard due soon Training by type', () => {
	it('lists both warning levels soonest first and counts them as current, distinguishing records from people', async () => {
		const ctx = buildCtx();
		(ctx.store as ReturnType<typeof createInMemoryDataStore>).seed(
			'personnel_trainings',
			[
				['able', 'required', '2026-10-09'],
				['baker', 'required', '2026-11-18'],
				['cole', 'required', '2026-09-20'],
				['dunn', 'required', '2027-09-29'],
				['able', 'second', '2026-10-20'],
				['baker', 'second', '2027-09-29'],
				['cole', 'second', '2027-09-29'],
				['dunn', 'second', '2027-09-29']
			].map(([personnelId, typeId, expiry], index) => ({
				id: `completion-${index}`,
				organization_id: ORG,
				personnel_id: personnelId,
				training_type_id: typeId,
				completion_date: completedForExpiry(expiry),
				expiration_date: null,
				notes: null,
				certificate_url: null
			}))
		);
		const personnel = ['able', 'baker', 'cole', 'dunn'].map((id) => ({
			id,
			groupId: 'alpha',
			rank: 'SGT',
			lastName: id,
			firstName: 'Pat'
		})) as never[];

		const { trainingSummary } = await fetchDashboardTrainingSummary(ctx, {
			personnel,
			trainingTypes: [makeTrainingType('required'), makeTrainingType('second')],
			onboardingPersonnelIds: [],
			asOf: '2026-09-29'
		});

		expect(trainingSummary.dueSoonByType).toEqual([
			{
				trainingTypeId: 'required',
				people: [
					{ personnelId: 'able', daysLeft: 10, status: 'warning-orange' },
					{ personnelId: 'baker', daysLeft: 50, status: 'warning-yellow' }
				]
			},
			{ trainingTypeId: 'second', people: [{ personnelId: 'able', daysLeft: 21, status: 'warning-orange' }] }
		]);
		expect(trainingSummary).toMatchObject({
			current: 7,
			expired: 1,
			missing: 0,
			dueSoonCount: 3,
			dueSoonPersonnelCount: 2,
			byGroup: [{ groupId: 'alpha', current: 7, applicable: 8 }]
		});
	});
});
