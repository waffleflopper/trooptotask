// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RankCatalogEntry } from '$features/personnel/contracts';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
import type { TrainingWorkspaceHydration, TrainingWorkspaceReadiness } from './contracts';
import { TrainingPageContext } from './contexts/TrainingPageContext.svelte';
import { trainingWorkspaceLane } from './trainingWorkspaceLane';

vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/org/org-1/training'), state: {} } }));

type Source =
	| { hydration: TrainingWorkspaceHydration }
	| { access: 'restricted' }
	| Promise<{ hydration: TrainingWorkspaceHydration }>;

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()?.();
	for (const target of Object.values(trainingWorkspaceLane)) target.unload();
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function pageContext(orgId: string) {
	return new TrainingPageContext(
		{ orgId, orgName: 'Test Company', workspaceReady: true },
		{ orgId, ...createClientAccess({ membershipRole: 'member', capabilityMap: createCapabilityMap('view') }) },
		async () => false,
		() => undefined
	);
}

function training(
	readiness: TrainingWorkspaceReadiness | Promise<TrainingWorkspaceReadiness>,
	rankCatalog: RankCatalogEntry[]
): TrainingWorkspaceHydration {
	return {
		orgId: 'org-1',
		confirmedChangesByTab: {},
		personnel: { snapshotKey: 'people', items: [] },
		groups: { snapshotKey: 'groups', items: [] },
		trainingTypes: { snapshotKey: 'types', items: [] },
		trainingViews: { snapshotKey: 'views', items: [] },
		personnelTrainings: { snapshotKey: 'records', items: [] },
		pinnedGroups: { snapshotKey: 'pins', items: [] },
		rankCatalog: { snapshotKey: 'ranks', items: rankCatalog },
		readiness: { snapshotKey: 'readiness', items: readiness }
	};
}

function showTraining(first: Source) {
	let source = $state.raw<Source>(first);
	const shell = { org: { id: 'org-1' } };
	cleanups.push(
		$effect.root(() => {
			new LaneWorkspace({ source: () => source, shell: () => shell, lane: trainingWorkspaceLane });
		})
	);
	flushSync();
	return (next: Source) => {
		source = next;
		flushSync();
	};
}

const pettyOfficer: RankCatalogEntry = {
	code: 'PO2',
	label: 'Petty Officer Second Class',
	service: 'navy',
	category: 'enlisted',
	payGrade: 'E-5',
	state: 'active',
	sortOrder: 0
};

describe('Training workspace lane', () => {
	it("gives the page the Organization's streamed goal, day and rank catalog, and takes them back on denial", async () => {
		const ctx = pageContext('org-1');
		let deliver!: (readiness: TrainingWorkspaceReadiness) => void;
		const show = showTraining(
			Promise.resolve({ hydration: training(new Promise((resolve) => (deliver = resolve)), [pettyOfficer]) })
		);
		deliver({ readinessGoalPercent: 85, readinessAsOf: '2026-10-14' });
		await settle();

		expect({ goal: ctx.readinessGoalPercent, asOf: ctx.readinessAsOf, ranks: ctx.rankCatalog }).toEqual({
			goal: 85,
			asOf: '2026-10-14',
			ranks: [pettyOfficer]
		});

		show({ access: 'restricted' });
		expect({ goal: ctx.readinessGoalPercent, asOf: ctx.readinessAsOf, ranks: ctx.rankCatalog }).toEqual({
			goal: 90,
			asOf: '',
			ranks: []
		});
	});
});
