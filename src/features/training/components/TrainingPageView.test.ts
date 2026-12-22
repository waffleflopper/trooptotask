import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
// @vitest-environment happy-dom
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap, type GroupCoverage } from '$lib/access/memberAccessShape';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrainingPageView from './TrainingPageView.svelte';
import { trainingTypesStore } from '$features/training/stores/trainingTypes.svelte';
import { trainingViewsStore } from '$features/training/stores/trainingViews.svelte';
import { personnelTrainingsStore } from '$features/training/stores/personnelTrainings.svelte';
import { trainingReadinessSnapshots } from '$features/training/webSources.svelte';
import { personnelRosterSnapshots } from '$features/personnel';
import { pinnedGroupsSnapshots } from '$features/personnel';
import { groupCatalogSnapshots } from '$features/personnel';
import type { Personnel } from '$features/personnel/contracts';
import type { Group } from '$features/personnel/contracts';
import type { TrainingType } from '$features/training/training.types';
import { TrainingPageContext } from '$features/training/contexts/TrainingPageContext.svelte';
import { ModalRegistry } from '$lib/web/modalRegistry.svelte';
import ExcelJS from 'exceljs';
import * as workbookHelpers from '$lib/utils/workbook';
import { flushSync, tick } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import { goto } from '$app/navigation';
import { SHORT_TOUCH_QUERY } from '$lib/hooks/is-mobile.svelte';
vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	invalidate: vi.fn(),
	invalidateAll: vi.fn()
}));

const trainingType: TrainingType = {
	id: 'type-1',
	name: 'CPR',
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
	color: '#22c55e',
	sortOrder: 0,
	expirationDateOnly: false,
	canBeExempted: false,
	exemptPersonnelIds: [],
	isOptional: false,
	archivedAt: null
};

const groups: Group[] = [
	{ id: 'group-1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const },
	{ id: 'group-2', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const }
];

const personnel: Personnel[] = [
	{
		id: 'person-1',
		rank: 'SGT',
		lastName: 'Smith',
		firstName: 'Jane',
		mos: '68W',
		clinicRole: 'Medic',
		groupId: 'group-1',
		groupName: 'Alpha'
	},
	{
		id: 'person-2',
		rank: 'SPC',
		lastName: 'Adams',
		firstName: 'John',
		mos: '11B',
		clinicRole: 'Line',
		groupId: 'group-2',
		groupName: 'Bravo'
	}
] as Personnel[];

describe('TrainingPageView', () => {
	beforeEach(() => {
		personnelRosterSnapshots.load(personnel, 'org-1');
		groupCatalogSnapshots.load(groups, 'org-1');
		trainingTypesStore.load([trainingType], 'org-1');
		trainingViewsStore.load([], 'org-1');
		personnelTrainingsStore.load([], 'org-1');
		pinnedGroupsSnapshots.load(['Alpha'], 'org-1');
		trainingReadinessSnapshots.load({ readinessGoalPercent: 90, readinessAsOf: '2026-10-25' }, 'org-1');
	});

	afterEach(() => {
		cleanup();
		vi.mocked(goto).mockClear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
		personnelRosterSnapshots.load([], 'org-test-reset');
		groupCatalogSnapshots.load([], 'org-test-reset');
		trainingTypesStore.load([], 'org-test-reset');
		trainingViewsStore.load([], 'org-test-reset');
		personnelTrainingsStore.load([], 'org-test-reset');
		pinnedGroupsSnapshots.load([], 'org-test-reset');
		trainingReadinessSnapshots.unload();
	});

	function exportContext(
		capability: 'view' | 'none' = 'view',
		orgId = 'org-1',
		getScope: () => GroupCoverage = () => ({ kind: 'organization' }),
		workspaceReady = true
	): TrainingPageContext {
		const access = createClientAccess(() => ({
			membershipRole: 'member',
			capabilityMap: { ...createCapabilityMap('none'), training: capability },
			scopeSet: getScope()
		}));
		return new TrainingPageContext(
			{ orgId, orgName: 'Test Org', workspaceReady },
			{
				...access,
				orgId,
				orgUrlSegment: orgId,
				get scopeSet() {
					return access.scopeSet;
				}
			},
			vi.fn().mockResolvedValue(true),
			vi.fn()
		);
	}

	function captureDownload() {
		const blobs: Blob[] = [];
		const filenames: string[] = [];
		const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
			blobs.push(blob as Blob);
			return 'blob:training-export';
		});
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
			filenames.push(this.download);
		});
		return { blobs, filenames, createUrl };
	}

	function holdWorkbook() {
		const generated = Promise.withResolvers<Blob>();
		const release = Promise.withResolvers<void>();
		const original = workbookHelpers.workbookBlob;
		vi.spyOn(workbookHelpers, 'workbookBlob').mockImplementation(async (workbook) => {
			const blob = await original(workbook);
			generated.resolve(blob);
			await release.promise;
			return blob;
		});
		return { generated: generated.promise, release: release.resolve };
	}

	it('suppresses an old-scope workbook when same-Organization access narrows while Training view remains allowed', async () => {
		const scope = writable<GroupCoverage>({ kind: 'organization' });
		const liveScope = fromStore(scope);
		const ctx = exportContext('view', 'org-1', () => liveScope.current);
		const { filenames } = captureDownload();
		const pending = holdWorkbook();
		render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });
		await fireEvent.click(screen.getByRole('button', { name: 'Export' }));
		const blob = await pending.generated;
		const parsed = new ExcelJS.Workbook();
		await parsed.xlsx.load(
			Buffer.from(await blob.arrayBuffer()) as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]
		);
		expect(parsed.getWorksheet('Training Matrix')!.getSheetValues().slice(2)).toEqual([
			[undefined, 'Name', 'Rank', 'Group', 'CPR'],
			[undefined, 'Adams, John', 'SPC', 'Bravo', 'missing'],
			[undefined, 'Smith, Jane', 'SGT', 'Alpha', 'missing']
		]);
		scope.set(groupCoverageForTest({ kind: 'groups', groupIds: ['group-1'] }));
		await tick();
		expect(ctx.personnel.map((person) => person.id)).toEqual(['person-1']);
		expect(ctx.canViewTraining).toBe(true);
		pending.release();
		await waitFor(() =>
			expect((screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement).disabled).toBe(false)
		);
		expect(filenames).toEqual([]);
	});

	it.each([
		['Group', { selectedGroupId: 'deleted-group' }],
		['view', { selectedViewId: 'deleted-view' }]
	])('opens the matrix and forgets a saved %s that was deleted', (_, saved) => {
		const ready = writable(false);
		const workspaceReady = fromStore(ready);
		const savePreferences = vi.fn();
		const access = createClientAccess({
			membershipRole: 'member',
			capabilityMap: createCapabilityMap('configure'),
			scopeSet: { kind: 'organization' }
		});
		const ctx = new TrainingPageContext(
			{
				orgId: 'org-1',
				orgName: 'Test Org',
				get workspaceReady() {
					return workspaceReady.current;
				},
				userPreferences: {
					training: {
						selectedGroupId: null,
						selectedViewId: null,
						matrixViewMode: 'by-group',
						matrixColorAll: false,
						matrixCurrentMark: 'date',
						matrixNeedsActionOnly: false,
						...saved
					}
				}
			},
			{ ...access, orgId: 'org-1', orgUrlSegment: 'org-1' },
			vi.fn(),
			savePreferences
		);
		render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });

		flushSync(() => ready.set(true));

		expect(screen.getByTestId('training-matrix')).toBeTruthy();
		const [field] = Object.keys(saved);
		expect(savePreferences.mock.calls).toEqual([[{ training: { [field]: null } }]]);
	});

	it.each(['organization changes', 'access disappears', 'unmounts'] as const)(
		'cancels a delayed download when the workspace %s',
		async (condition) => {
			const { filenames } = captureDownload();
			const pending = holdWorkbook();
			const modals = new ModalRegistry();
			const view = render(TrainingPageView, { props: { ctx: exportContext(), modals } });
			await fireEvent.click(screen.getByRole('button', { name: 'Export' }));
			await pending.generated;
			if (condition === 'organization changes') await view.rerender({ ctx: exportContext('view', 'org-2'), modals });
			if (condition === 'access disappears') await view.rerender({ ctx: exportContext('none'), modals });
			if (condition === 'unmounts') view.unmount();
			pending.release();
			await tick();
			expect(filenames).toEqual([]);
		}
	);
	it.each([
		['a phone on its side', true],
		['any other screen', false]
	])('offers the status key under Display on %s', async (_, onItsSide) => {
		vi.stubGlobal('matchMedia', (query: string) => ({
			matches: onItsSide && query === SHORT_TOUCH_QUERY,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn()
		}));
		render(TrainingPageView, { props: { ctx: exportContext(), modals: new ModalRegistry() } });
		await fireEvent.click(screen.getByRole('button', { name: /^More Training/ }));
		await fireEvent.click(await screen.findByRole('menuitem', { name: 'Display' }));
		const toggle = screen.queryByRole('menuitemcheckbox', { name: 'Show status key' });
		expect(toggle !== null).toBe(onItsSide);
		if (toggle) {
			expect(toggle.getAttribute('aria-checked')).toBe('false');
			await fireEvent.click(toggle);
			expect(screen.getByRole('menuitemcheckbox', { name: 'Show status key' }).getAttribute('aria-checked')).toBe(
				'true'
			);
		}
	});
});
