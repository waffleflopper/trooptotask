import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
// @vitest-environment happy-dom
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap, type GroupCoverage } from '$lib/access/memberAccessShape';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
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
import type { TrainingMatrixDisplay } from '$features/training/contracts';
import type { TrainingType } from '$features/training/training.types';
import { TrainingPageContext } from '$features/training/contexts/TrainingPageContext.svelte';
import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
import ExcelJS from 'exceljs';
import * as workbookHelpers from '$lib/utils/workbook';
import { tick } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import { goto } from '$app/navigation';
import { openToolbarMore } from '$lib/test-support/toolbarWidths';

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

interface TrainingPageViewTestCtx {
	selectedViewId: string | null;
	setSelectedViewId: ReturnType<typeof vi.fn>;
	canManageConfig: boolean;
	canViewTraining: boolean;
	canRecordTraining: boolean;
	groups: Group[];
	selectedGroupId: string;
	setSelectedGroupId: ReturnType<typeof vi.fn>;
	syncGroupParam: ReturnType<typeof vi.fn>;
	groupFilterOptions: Array<{ value: string; label: string }>;
	viewMode: 'alphabetical' | 'by-group';
	setViewMode: ReturnType<typeof vi.fn>;
	matrixDisplay: TrainingMatrixDisplay;
	setMatrixDisplay: ReturnType<typeof vi.fn>;
	filteredPersonnel: Personnel[];
	orgId: string;
	orgName: string;
	workspaceReady: boolean;
	personnel: Personnel[];
	searchQuery: string;
	readinessAsOf: string;
	readinessGoalPercent: number | null;
	handleSaveTraining: ReturnType<typeof vi.fn>;
	handlePersonClick: ReturnType<typeof vi.fn>;
}

function makeCtx(viewMode: 'alphabetical' | 'by-group', overrides: Partial<TrainingPageViewTestCtx> = {}) {
	return {
		selectedViewId: null,
		setSelectedViewId: vi.fn(),
		canManageConfig: true,
		canViewTraining: true,
		canRecordTraining: true,
		groups,
		selectedGroupId: '',
		setSelectedGroupId: vi.fn(),
		syncGroupParam: vi.fn(),
		groupFilterOptions: [
			{ value: '', label: 'Group: All' },
			{ value: 'group-1', label: 'Alpha' },
			{ value: 'group-2', label: 'Bravo' }
		],
		viewMode,
		setViewMode: vi.fn(),
		matrixDisplay: { matrixColorAll: false, matrixCurrentMark: 'date', matrixNeedsActionOnly: false },
		setMatrixDisplay: vi.fn(),
		filteredPersonnel: personnel,
		orgId: 'org-1',
		orgName: 'Test Org',
		workspaceReady: true,
		personnel,
		searchQuery: '',
		readinessAsOf: '2026-10-25',
		readinessGoalPercent: 90,
		handleSaveTraining: vi.fn(),
		handlePersonClick: vi.fn(),
		...overrides
	} satisfies TrainingPageViewTestCtx;
}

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

	describe('Due soon and Record class', () => {
		it('hides Record class from a viewer who cannot record training', () => {
			render(TrainingPageView, {
				props: {
					ctx: makeCtx('alphabetical', { canRecordTraining: false }) as unknown as TrainingPageContext,
					modals: new ModalRegistry()
				}
			});

			expect(screen.queryByRole('button', { name: 'Record class for CPR' })).toBeNull();
		});
	});

	function memberContext(training: 'operate' | 'view'): TrainingPageContext {
		const org = {
			orgId: 'org-1',
			orgUrlSegment: 'org-1',
			...createClientAccess({
				membershipRole: 'member',
				capabilityMap: { ...createCapabilityMap('none'), training },
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['group-1'] })
			})
		};
		return new TrainingPageContext(
			{ orgId: 'org-1', orgName: 'Test Org', workspaceReady: true },
			org,
			vi.fn().mockResolvedValue(true),
			vi.fn().mockResolvedValue(undefined)
		);
	}

	it('offers Import from More to someone who can record completions, and no configuration commands', async () => {
		render(TrainingPageView, { props: { ctx: memberContext('operate'), modals: new ModalRegistry() } });

		const menu = await openToolbarMore('Training controls');
		expect(within(menu).queryByRole('menuitem', { name: 'Manage types' })).toBeNull();
		expect(within(menu).queryByRole('menuitem', { name: 'Manage views' })).toBeNull();
		await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Import' }));

		await waitFor(() => expect(goto).toHaveBeenCalledWith('/org/org-1/training/import'));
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

	describe('header counts and search', () => {
		const smithRecord = {
			id: 'record-1',
			personnelId: 'person-1',
			trainingTypeId: 'type-1',
			completionDate: '2026-06-15',
			expirationDate: '2027-06-15',
			notes: null,
			certificateUrl: null
		};
		const adamsExpired = {
			...smithRecord,
			id: 'record-2',
			personnelId: 'person-2',
			completionDate: '2024-06-15',
			expirationDate: '2025-06-15'
		};
		const matrixNames = () =>
			[...screen.getByTestId('training-matrix').querySelectorAll('[data-matrix-row] th')].map(
				(header) => header.textContent?.replace(/\s+/g, ' ').trim() ?? ''
			);

		beforeEach(() => personnelTrainingsStore.load([smithRecord, adamsExpired], 'org-1'));

		it('keeps the header counts on every person when a Group is selected', async () => {
			const ctx = exportContext();
			ctx.setViewMode('alphabetical');
			ctx.setSelectedGroupId('group-1');
			render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });

			expect(matrixNames()).toEqual(['SGT Smith, Jane']);
			expect(screen.getByText('1 expired')).toBeTruthy();
		});
	});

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

	it('downloads the selected group snapshot with hidden saved-view columns and prevents duplicate exports while busy', async () => {
		trainingTypesStore.load(
			[
				trainingType,
				{
					...trainingType,
					id: 'optional',
					name: 'Orientation',
					expirationMonths: null,
					isOptional: true,
					sortOrder: -1
				}
			],
			'org-1'
		);
		trainingViewsStore.load(
			[
				{
					id: 'focus',
					name: 'Focus',
					columnIds: ['type-1'],
					createdBy: 'user',
					createdAt: '2026-01-01',
					updatedAt: '2026-01-01'
				}
			],
			'org-1'
		);
		personnelTrainingsStore.load(
			[
				{
					id: 'completion',
					personnelId: 'person-1',
					trainingTypeId: 'type-1',
					completionDate: '2025-02-03',
					expirationDate: '2026-02-03',
					notes: null,
					certificateUrl: null
				}
			],
			'org-1'
		);
		const ctx = exportContext();
		ctx.setSelectedGroupId('group-1');
		ctx.setSelectedViewId('focus');
		const { blobs, filenames } = captureDownload();
		const pending = holdWorkbook();
		render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });
		const button = screen.getByRole('button', { name: 'Export' });
		button.focus();
		await Promise.all([fireEvent.click(button), fireEvent.click(button)]);
		await pending.generated;
		const exporting = screen.getByRole('button', { name: 'Exporting...' }) as HTMLButtonElement;
		expect([exporting === document.activeElement, exporting.disabled, exporting.getAttribute('aria-disabled')]).toEqual(
			[true, false, 'true']
		);
		await fireEvent.click(exporting);
		personnelTrainingsStore.items[0].completionDate = '2040-01-01';
		ctx.setSelectedGroupId('group-2');
		pending.release();
		await waitFor(() => expect(filenames).toHaveLength(1));
		const parsed = new ExcelJS.Workbook();
		await parsed.xlsx.load(
			Buffer.from(await blobs[0].arrayBuffer()) as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]
		);
		expect(parsed.getWorksheet('Training Matrix')!.getSheetValues().slice(2)).toEqual([
			[undefined, 'Name', 'Rank', 'Group', 'Orientation (completion only)', 'CPR'],
			[undefined, 'Smith, Jane', 'SGT', 'Alpha', 'not required', '2025-02-03']
		]);
		expect(filenames[0]).toMatch(/^training-matrix-\d{4}-\d{2}-\d{2}\.xlsx$/);
		expect(parsed.getWorksheet('Training Matrix')!.getCell('A1').value).toContain(
			`Exported ${filenames[0].slice('training-matrix-'.length, -'.xlsx'.length)}.`
		);
		expect((screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement).disabled).toBe(false);
	});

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
});
