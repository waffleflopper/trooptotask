import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { loadOrganizationRankCatalog } from '$features/personnel/index.server';
import {
	createInMemoryTrainingCatalogPersistence,
	createInMemoryTrainingCompletionPersistence
} from '$features/training/server/inMemoryTrainingPersistence.test-support.server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import type { OrganizationSettingsReader } from '$features/organization/contracts';
import type { GroupPersistence, Personnel, SelfPinPersistence } from '$features/personnel/contracts';
import type { GroupCoverage } from '$lib/access/memberAccessShape';
import type { PersonnelTrainingRosterPort } from '$features/personnel/index.server';
import {
	createInMemoryDataStore,
	createQueryWithRawStorePortsContext
} from '$features/training/server/trainingPersistence.test-support.server';
import { createTestRankCatalogPersistence } from '$features/personnel/inMemoryPersonnelPorts.test-support.server';
import type { AdmittedOrganizationRequest } from '$lib/server/adapters/admission.server';
import {
	createInMemoryGroupPersistence,
	createInMemorySelfPinPersistence
} from '$features/personnel/inMemoryPersonnelPersistence.test-support.server';

const { findManyMock, listRosterCandidatesMock, loadWithRequestMock, mockCtx } = vi.hoisted(() => {
	const findManyMock = vi.fn();
	const listRosterCandidatesMock = vi.fn();
	const loadWithRequestMock = vi.fn();

	return {
		findManyMock,
		listRosterCandidatesMock,
		loadWithRequestMock,
		mockCtx: {
			auth: {
				userId: 'user-1',
				orgId: '11111111-1111-1111-1111-111111111111',
				capabilityMap: {
					calendar: 'view',
					personnel: 'configure',
					training: 'configure',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' } as GroupCoverage
			},
			store: {
				findMany: findManyMock
			},
			rankCatalog: undefined as unknown as ReturnType<typeof createTestRankCatalogPersistence>,
			loadRankCatalog: undefined as unknown as () => Promise<
				import('$features/personnel/contracts').RankCatalogEntry[]
			>,
			trainingCatalog: undefined as unknown as ReturnType<typeof createInMemoryTrainingCatalogPersistence>,
			trainingCompletions: undefined as unknown as ReturnType<typeof createInMemoryTrainingCompletionPersistence>,
			groups: undefined as unknown as Pick<GroupPersistence, 'listCatalog'>,
			selfPins: undefined as unknown as Pick<SelfPinPersistence, 'listGroupIds'>,
			personnelTrainingRoster: undefined as unknown as PersonnelTrainingRosterPort,
			organizationSettings: undefined as unknown as OrganizationSettingsReader
		}
	};
});

vi.mock('$lib/server/adapters/httpAdapter', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/httpAdapter')>(
		'$lib/server/adapters/httpAdapter'
	);
	return {
		...actual,
		loadWithRequest: loadWithRequestMock
	};
});

import { streamTrainingWorkspaceBootstrap } from './trainingWorkspace.server';

function granted<T extends object>(workspace: T): Exclude<T, { access: 'restricted' }> {
	if ('access' in workspace) throw new Error('Expected a granted workspace');
	return workspace as Exclude<T, { access: 'restricted' }>;
}

describe('streamTrainingWorkspaceBootstrap', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockCtx.auth.capabilityMap = {
			calendar: 'view',
			personnel: 'configure',
			training: 'configure',
			criticalTasks: 'view',
			onboarding: 'view',
			ratingScheme: 'view'
		};
		mockCtx.auth.scopeSet = { kind: 'organization' };
		const store = createInMemoryDataStore();
		store.findMany = findManyMock;
		mockCtx.rankCatalog = createTestRankCatalogPersistence(store, mockCtx.auth.orgId);
		mockCtx.loadRankCatalog = () => loadOrganizationRankCatalog(mockCtx as never, { authorization: 'training-view' });
		mockCtx.trainingCatalog = createInMemoryTrainingCatalogPersistence(store, mockCtx.auth.orgId);
		mockCtx.trainingCompletions = createInMemoryTrainingCompletionPersistence(store, mockCtx.auth.orgId);
		mockCtx.groups = createInMemoryGroupPersistence(store, mockCtx.auth.orgId, mockCtx.auth.scopeSet);
		mockCtx.selfPins = createInMemorySelfPinPersistence(store, mockCtx.auth.orgId, mockCtx.auth.userId);
		mockCtx.personnelTrainingRoster = {
			listActiveForWorkspace: listRosterCandidatesMock,
			listActiveForReports: vi.fn(),
			findWriteSubjects: vi.fn()
		};
		const settings = createQueryWithRawStorePortsContext();
		settings.rawStore.seed('organizations', [
			{ id: mockCtx.auth.orgId, name: 'Test Company', training_readiness_goal_percent: 85 }
		]);
		mockCtx.organizationSettings = settings.organizationSettings;
		listRosterCandidatesMock.mockResolvedValue([]);
		loadWithRequestMock.mockImplementation((_request, config) => {
			const data = config.fn(mockCtx as never);
			return config.defer ? { data } : data;
		});
	});

	it('loads Training roster candidates through the Personnel-owned Training port without Personnel lane access', async () => {
		const personnel = [
			{
				id: 'p-alpha',
				slug: 'alpha-jane',
				rank: 'SGT',
				lastName: 'Alpha',
				firstName: 'Jane',
				mos: '68W',
				clinicRole: 'Medic',
				groupId: 'group-alpha',
				groupName: 'Alpha',
				archivedAt: null
			}
		] satisfies Personnel[];
		mockCtx.auth.capabilityMap = {
			calendar: 'view',
			personnel: 'none',
			training: 'operate',
			criticalTasks: 'view',
			onboarding: 'view',
			ratingScheme: 'view'
		};
		mockCtx.auth.scopeSet = groupCoverageForTest({ kind: 'groups', groupIds: ['group-alpha'] });
		listRosterCandidatesMock.mockResolvedValue(personnel);
		const savedGroups = [
			{ id: 'group-alpha', name: 'Alpha', sort_order: 0 },
			{ id: 'group-bravo', name: 'Bravo', sort_order: 1 }
		];
		findManyMock.mockImplementation(
			(table: string, _orgId: string, _filters: unknown, options?: { inFilters?: { id?: string[] } }) =>
				table === 'personnel'
					? Promise.reject(new Error('Personnel SELECT denied for this Training-only actor'))
					: Promise.resolve(
							table === 'groups'
								? savedGroups.filter((row) => !options?.inFilters?.id || options.inFilters.id.includes(row.id))
								: []
						)
		);
		const scopedStore = createInMemoryDataStore();
		scopedStore.findMany = findManyMock;
		mockCtx.groups = createInMemoryGroupPersistence(scopedStore, mockCtx.auth.orgId, mockCtx.auth.scopeSet);

		const routeData = await streamTrainingWorkspaceBootstrap({
			request: { auth: mockCtx.auth } as unknown as AdmittedOrganizationRequest,
			cookies: { get: () => undefined, getAll: () => [] } as unknown as Cookies
		});
		const workspace = granted(await routeData.training.data);

		await expect(workspace.data.personnel).resolves.toEqual(personnel);
		await expect(workspace.data.groups).resolves.toEqual([
			expect.objectContaining({ id: 'group-alpha', name: 'Alpha' })
		]);
		expect(listRosterCandidatesMock).toHaveBeenCalledWith(mockCtx.auth);
		await expect(workspace.data.rankCatalog).resolves.toEqual([]);
	});
});
