// @vitest-environment happy-dom
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TrainingPageContext } from './TrainingPageContext.svelte';
import type { CapabilityMap } from '$lib/access/memberAccessShape';
import type { Personnel } from '$features/personnel/contracts';
import type { Group } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingType } from '$features/training/training.types';
import { personnelTrainingsStore } from '$features/training/stores/personnelTrainings.svelte';
import { personnelRosterSnapshots } from '$features/personnel';
import { groupCatalogSnapshots } from '$features/personnel';
import { NESTED_GROUPS } from '$lib/test-support/nestedGroups';
import { trainingRankCatalogStore } from '$features/training/stores/rankCatalog.svelte';
import { trainingViewsStore } from '$features/training/stores/trainingViews.svelte';
import { trainingTypesStore } from '$features/training/stores/trainingTypes.svelte';
import { toastStore } from '$lib/stores/toast.svelte';

const { gotoMock, invalidateMock, savePreferencesMock, pageMock } = vi.hoisted(() => ({
	gotoMock: vi.fn(),
	invalidateMock: vi.fn(),
	savePreferencesMock: vi.fn(),
	pageMock: { url: new URL('http://localhost/org/org-1/training'), state: {} as Record<string, unknown> }
}));

vi.mock('$app/navigation', () => ({
	goto: gotoMock,
	invalidate: invalidateMock,
	invalidateAll: vi.fn()
}));
vi.mock('$app/state', () => ({ page: pageMock }));

function makeOrg() {
	return {
		orgId: 'test-org',
		orgUrlSegment: 'test-org',
		...createClientAccess({ membershipRole: 'member', capabilityMap: createCapabilityMap('configure') })
	};
}

function makePolicyOrg(options: { training: CapabilityMap['training'] }) {
	return {
		orgId: 'test-org',
		orgUrlSegment: 'test-org',
		...createClientAccess({
			membershipRole: 'member',
			capabilityMap: { ...createCapabilityMap('none'), training: options.training }
		})
	};
}

const mockPerson: Personnel = {
	id: 'p-1',
	firstName: 'Jane',
	lastName: 'Smith',
	rank: 'SGT',
	clinicRole: null,
	groupId: 'g-1',
	groupName: 'Alpha',
	orgId: 'org-1',
	phone: null,
	email: null,
	notes: null,
	archivedAt: null
} as unknown as Personnel;

const mockPerson2: Personnel = {
	id: 'p-2',
	firstName: 'Aaron',
	lastName: 'Adams',
	rank: 'SPC',
	clinicRole: 'Medic',
	groupId: 'g-2',
	groupName: 'Bravo',
	orgId: 'org-1',
	phone: null,
	email: null,
	notes: null,
	archivedAt: null
} as unknown as Personnel;

const mockType: TrainingType = {
	id: 't-1',
	name: 'CPR',
	sortOrder: 0,
	color: '#3b82f6',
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
	expirationDateOnly: false,
	canBeExempted: true,
	exemptPersonnelIds: ['p-1'],
	isOptional: false,
	archivedAt: null
};

const mockGroups: Group[] = [
	{ id: 'g-1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const },
	{ id: 'g-2', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const },
	{ id: 'g-empty', name: 'Charlie', sortOrder: 2, parentId: null, depth: 1 as const }
];

function makeData(overrides: Record<string, unknown> = {}) {
	return {
		orgId: 'org-1',
		orgName: 'Test Org',
		workspaceReady: true,
		isOwner: false,
		isAdmin: false,
		...overrides
	};
}

const submitRemovalRequest = vi.fn().mockResolvedValue(true);
type ContextArgs = ConstructorParameters<typeof TrainingPageContext>;
function makeContext(data: ContextArgs[0], org: ContextArgs[1]) {
	return new TrainingPageContext(data, org, submitRemovalRequest, savePreferencesMock);
}

describe('TrainingPageContext', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		submitRemovalRequest.mockReset().mockResolvedValue(true);
		vi.unstubAllGlobals();
		savePreferencesMock.mockReset();
		gotoMock.mockReset();
		pageMock.url = new URL('http://localhost/org/org-1/training');
		pageMock.state = {};
		personnelRosterSnapshots.load([mockPerson, mockPerson2], 'org-1');
		groupCatalogSnapshots.load(mockGroups, 'org-1');
		trainingRankCatalogStore.load([], 'org-1');
		trainingViewsStore.load([], 'org-1');
		trainingTypesStore.load([], 'org-1');
		personnelTrainingsStore.load([], 'org-1');
	});

	describe('handleToggleExempt', () => {
		it.each([
			[true, 400, 'That Training type is no longer available.', 'That Training type is no longer available.'],
			[true, 500, 'Internal server error', 'Failed to mark exempt. Try again.'],
			[false, 500, 'Internal server error', 'Failed to remove exemption. Try again.']
		] as const)(
			'keeps the saved exemption and says why when exempt=%s is refused with %i',
			async (exempt, status, serverMessage, shown) => {
				const saved = { ...mockType, canBeExempted: true, exemptPersonnelIds: exempt ? [] : [mockPerson.id] };
				trainingTypesStore.load([saved], 'org-1');
				vi.stubGlobal('fetch', async () => Response.json({ message: serverMessage }, { status }));
				const errorToast = vi.spyOn(toastStore, 'error').mockImplementation(() => 'error');
				const ctx = makeContext(makeData(), makePolicyOrg({ training: 'configure' }));

				expect(await ctx.handleToggleExempt(saved.id, mockPerson.id, exempt)).toBe(false);
				expect(errorToast).toHaveBeenCalledExactlyOnceWith(shown);
				expect(trainingTypesStore.items[0].exemptPersonnelIds).toEqual(saved.exemptPersonnelIds);
			}
		);
	});

	describe('canManageConfig', () => {
		it('is false without Training configure capability', () => {
			const org = makePolicyOrg({ training: 'operate' });
			const ctx = makeContext(makeData(), org);
			expect(ctx.canManageConfig).toBe(false);
		});

		it('keeps Group-scoped configurators in the matrix without Organization-wide controls', () => {
			const org = {
				orgId: 'test-org',
				orgUrlSegment: 'test-org',
				...createClientAccess({
					membershipRole: 'member',
					capabilityMap: { ...createCapabilityMap('none'), training: 'configure' },
					scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['g-1'] })
				})
			};
			const ctx = makeContext(makeData(), org);

			expect(ctx.canViewTraining).toBe(true);
			expect(ctx.canManageConfig).toBe(false);
		});
	});

	describe('training policy affordances', () => {
		it('denies record affordances for view-only capability', () => {
			const viewOnly = makeContext(makeData(), makePolicyOrg({ training: 'view' }));

			expect(viewOnly.canRecordTraining).toBe(false);
		});
	});

	describe('Group filter on nested Groups', () => {
		const member = (id: string, groupId: string): Personnel => ({ ...mockPerson, id, lastName: id, groupId });

		beforeEach(() => {
			groupCatalogSnapshots.load(NESTED_GROUPS, 'org-1');
			personnelRosterSnapshots.load(
				[
					member('Hale', 'platoon'),
					member('Irwin', 'squad'),
					member('Jones', 'alpha'),
					member('Kemp', 'other-squad'),
					member('Lowe', 'other-platoon')
				],
				'org-1'
			);
		});

		it("takes in a platoon's HQ, squads and teams and leaves out the other platoon", () => {
			const ctx = makeContext(makeData(), makeOrg());
			ctx.selectedGroupId = 'platoon';

			expect(ctx.filteredPersonnel.map((person) => person.id)).toEqual(['Hale', 'Irwin', 'Jones', 'Kemp']);
		});
	});

	it('reports a removal whose reply is lost as not confirmed and keeps the record', async () => {
		const record: PersonnelTraining = {
			id: 'record-1',
			personnelId: mockPerson.id,
			trainingTypeId: mockType.id,
			completionDate: '2026-01-05',
			expirationDate: '2027-01-05',
			notes: 'Retain me',
			certificateUrl: null
		};
		personnelTrainingsStore.load([record], 'org-1');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 500 })));
		const ctx = makeContext(makeData(), makeOrg());
		await expect(ctx.handleRemoveTraining(record.id)).resolves.toBe(false);
		expect(personnelTrainingsStore.items).toEqual([record]);
	});

	it('retains the completion on failed submission and retries through the bound removal callback', async () => {
		trainingTypesStore.load([mockType], 'org-1');
		const record: PersonnelTraining = {
			id: 'record-1',
			personnelId: mockPerson.id,
			trainingTypeId: mockType.id,
			completionDate: null,
			expirationDate: null,
			notes: 'Awaiting approval',
			certificateUrl: null
		};
		personnelTrainingsStore.load([record], 'org-1');
		vi.stubGlobal(
			'fetch',
			vi
				.fn()
				.mockResolvedValueOnce(Response.json({ requiresApproval: true }, { status: 202 }))
				.mockResolvedValueOnce(Response.json({ requiresApproval: true }, { status: 202 }))
		);
		submitRemovalRequest.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		const ctx = makeContext(makeData(), makeOrg());
		await expect(ctx.handleRemoveTraining(record.id)).rejects.toThrow();
		expect(personnelTrainingsStore.items).toEqual([record]);
		await expect(ctx.handleRemoveTraining(record.id)).resolves.toBe(true);
		expect(submitRemovalRequest.mock.calls.map((call) => call.slice(0, 5))).toEqual([
			[
				'org-1',
				'personnel_training',
				record.id,
				`${mockType.name} record for ${mockPerson.rank} ${mockPerson.lastName}`,
				'/org/org-1/training'
			],
			[
				'org-1',
				'personnel_training',
				record.id,
				`${mockType.name} record for ${mockPerson.rank} ${mockPerson.lastName}`,
				'/org/org-1/training'
			]
		]);
		expect(personnelTrainingsStore.items).toEqual([record]);
	});

	describe('handleSaveTrainingBatch', () => {
		const batchRecords = [
			{
				personnelId: mockPerson.id,
				trainingTypeId: mockType.id,
				completionDate: '2026-04-06',
				status: 'completed' as const
			}
		];

		const insertedTraining: PersonnelTraining = {
			id: 'training-inserted',
			personnelId: mockPerson.id,
			trainingTypeId: mockType.id,
			completionDate: '2026-04-06',
			expirationDate: '2027-04-06',
			notes: null,
			certificateUrl: null
		};

		const updatedTraining: PersonnelTraining = {
			...insertedTraining,
			id: 'training-updated',
			completionDate: '2026-05-01',
			expirationDate: '2027-05-01'
		};

		it('posts one batch request and merges inserted and updated results', async () => {
			const ctx = makeContext(makeData(), makeOrg());
			personnelTrainingsStore.load([{ ...updatedTraining, notes: 'Original notes' }], 'org-1');
			const fetchMock = vi.fn().mockResolvedValue({
				ok: true,
				status: 200,
				json: () =>
					Promise.resolve({ inserted: [insertedTraining], updated: [updatedTraining], exempted: [], errors: [] })
			});
			vi.stubGlobal('fetch', fetchMock);

			await ctx.handleSaveTrainingBatch(batchRecords);

			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/personnel-trainings/batch', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ records: batchRecords })
			});
			expect(personnelTrainingsStore.items).toEqual([updatedTraining, insertedTraining]);
		});

		it('keeps the records that saved and rejects naming each Soldier whose record did not', async () => {
			const ctx = makeContext(makeData(), makeOrg());
			personnelTrainingsStore.load([], 'org-1');
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue({
					ok: true,
					status: 200,
					json: () =>
						Promise.resolve({
							inserted: [insertedTraining],
							updated: [],
							exempted: [],
							errors: [{ index: 1, message: 'Training type not found' }]
						})
				})
			);

			await expect(
				ctx.handleSaveTrainingBatch([...batchRecords, { ...batchRecords[0], personnelId: 'p-2' }])
			).rejects.toThrow('1 not recorded. Adams: Training type not found');
			expect(personnelTrainingsStore.items).toEqual([insertedTraining]);
		});

		it('throws on non-OK response and does not mutate the training store', async () => {
			const ctx = makeContext(makeData(), makeOrg());
			personnelTrainingsStore.load([updatedTraining], 'org-1');
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue({
					ok: false,
					status: 403,
					json: () => Promise.resolve({ message: 'recording denied' })
				})
			);

			await expect(ctx.handleSaveTrainingBatch(batchRecords)).rejects.toThrow('recording denied');
			expect(personnelTrainingsStore.items).toEqual([updatedTraining]);
		});

		it('keeps the destination Organization records unchanged when an old batch response arrives', async () => {
			personnelTrainingsStore.load([], 'org-1');
			const ctx = makeContext(makeData(), makeOrg());
			let respond!: (response: Response) => void;
			const response = new Promise<Response>((resolve) => {
				respond = resolve;
			});
			vi.stubGlobal('fetch', vi.fn().mockReturnValue(response));
			const save = ctx.handleSaveTrainingBatch(batchRecords);
			const destinationRecord: PersonnelTraining = {
				id: 'destination-training',
				personnelId: 'destination-person',
				trainingTypeId: 'destination-type',
				completionDate: '2026-09-01',
				expirationDate: null,
				notes: 'Organization B original',
				certificateUrl: null
			};
			personnelTrainingsStore.load([destinationRecord], 'org-2');

			respond(Response.json({ inserted: [insertedTraining], updated: [] }));
			await save;

			expect(personnelTrainingsStore.items).toEqual([destinationRecord]);
		});
	});
});
