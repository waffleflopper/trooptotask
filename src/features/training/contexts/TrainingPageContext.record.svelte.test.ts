// @vitest-environment happy-dom
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import { personnelRosterSnapshots } from '$features/personnel';
import { groupCatalogSnapshots } from '$features/personnel';
import { trainingRankCatalogStore } from '$features/training/stores/rankCatalog.svelte';
import { trainingViewsStore } from '$features/training/stores/trainingViews.svelte';
import { trainingTypesStore } from '$features/training/stores/trainingTypes.svelte';
import { personnelTrainingsStore } from '$features/training/stores/personnelTrainings.svelte';
import { TrainingPageContext } from './TrainingPageContext.svelte';

const { pageMock } = vi.hoisted(() => ({
	pageMock: { url: new URL('http://localhost/org/org-1/training'), state: {} as Record<string, unknown> }
}));

vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn(), invalidateAll: vi.fn() }));
vi.mock('$app/state', () => ({ page: pageMock }));

function person(id: string, lastName: string): Personnel {
	return {
		id,
		firstName: 'Pat',
		lastName,
		rank: 'SGT',
		mos: '68W',
		clinicRole: '',
		groupId: 'g-1',
		groupName: 'Alpha'
	};
}
const mockPerson = person('p-1', 'Smith');

function org(training: 'configure' | 'view') {
	return {
		orgId: 'test-org',
		orgUrlSegment: 'test-org',
		...createClientAccess({
			membershipRole: 'member',
			capabilityMap: { ...createCapabilityMap('none'), training }
		})
	};
}

const makeData = () => ({ orgId: 'org-1', orgName: 'Test Org', workspaceReady: true, isOwner: false, isAdmin: false });

function makeContext(data: ReturnType<typeof makeData>, access: ReturnType<typeof org>) {
	return new TrainingPageContext(data, access, vi.fn().mockResolvedValue(true), vi.fn());
}

describe('TrainingPageContext record sheet', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		personnelRosterSnapshots.load([mockPerson], 'org-1');
		groupCatalogSnapshots.load(
			[{ id: 'g-1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const }],
			'org-1'
		);
		trainingRankCatalogStore.load([], 'org-1');
		trainingViewsStore.load([], 'org-1');
		trainingTypesStore.load([], 'org-1');
		personnelTrainingsStore.load([], 'org-1');
	});

	it('opens the linked record for a viewer who can record training, and nothing for one who cannot', () => {
		pageMock.url = new URL('http://localhost/org/org-1/training?person=p-1');

		expect(makeContext(makeData(), org('configure')).recordPerson?.id).toBe('p-1');
		expect(makeContext(makeData(), org('view')).recordPerson).toBeNull();
	});
});
