import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
// @vitest-environment happy-dom
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap, type GroupCoverage } from '$lib/access/memberAccessShape';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrainingPageView from './TrainingPageView.svelte';
import TrainingModals from './TrainingModals.svelte';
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
import {
	openToolbarMore,
	openToolbarSubmenu,
	stubToolbarWidths,
	toolbarDescription,
	type ToolbarWidths
} from '$lib/test-support/toolbarWidths';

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

	it('announces the loading skeleton as a busy status region and describes why export is unavailable', () => {
		personnelRosterSnapshots.load(personnel, 'org-stale');
		groupCatalogSnapshots.load(groups, 'org-stale');
		trainingTypesStore.load([trainingType], 'org-stale');
		personnelTrainingsStore.load([], 'org-stale');

		render(TrainingPageView, {
			props: {
				ctx: makeCtx('alphabetical', { orgId: 'org-2' }) as unknown as TrainingPageContext,
				modals: new ModalRegistry()
			}
		});

		const status = screen.getByRole('status', { name: 'Loading training matrix' });
		expect(status.getAttribute('aria-live')).toBe('polite');
		expect(status.hasAttribute('aria-busy')).toBe(false);
		const exportButton = screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;
		expect(exportButton.disabled).toBe(true);
		expect(toolbarDescription(exportButton)).toBe('Export unavailable while loading.');
	});

	describe('Due soon and Record class', () => {
		const expiring = {
			id: 'saved-1',
			personnelId: 'person-1',
			trainingTypeId: 'type-1',
			completionDate: '2025-11-10',
			expirationDate: '2026-11-10',
			notes: null,
			certificateUrl: null
		};

		it('opens the Due soon sheet from the toolbar, with the count of Soldiers in a warning window', async () => {
			personnelTrainingsStore.load([expiring], 'org-1');
			const modals = new ModalRegistry();
			render(TrainingPageView, { props: { ctx: makeCtx('alphabetical') as unknown as TrainingPageContext, modals } });

			const dueSoon = screen.getByRole('button', { name: /^Due soon/ });
			expect(dueSoon.textContent).toContain('1');
			await fireEvent.click(dueSoon);

			expect(modals.isOpen('due-soon')).toBe(true);
			expect(modals.payload<{ read: () => { loading: boolean; dueSoon: unknown } }>('due-soon')?.read()).toEqual({
				loading: false,
				dueSoon: [
					{
						trainingTypeId: 'type-1',
						people: [{ personnelId: 'person-1', daysLeft: 16, status: 'warning-orange' }]
					}
				]
			});
		});

		it('leaves the count off when no one is due soon', () => {
			render(TrainingPageView, {
				props: { ctx: makeCtx('alphabetical') as unknown as TrainingPageContext, modals: new ModalRegistry() }
			});

			expect(screen.getByRole('button', { name: /^Due soon/ }).textContent).not.toMatch(/\d/);
		});

		it('puts a Record class button on each column header for a recorder, naming that training', async () => {
			const modals = new ModalRegistry();
			render(TrainingPageView, { props: { ctx: makeCtx('alphabetical') as unknown as TrainingPageContext, modals } });

			await fireEvent.click(screen.getByRole('button', { name: 'Record class for CPR' }));

			expect(modals.payload('record-class')).toEqual({ typeId: 'type-1' });
		});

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

	describe('with an archived type', () => {
		const archived = { ...trainingType, id: 'type-9', name: 'SHARP', archivedAt: '2030-01-02T03:04:05Z' };

		it('shows no column for it, and keeps the active types', () => {
			trainingTypesStore.load([trainingType, archived], 'org-1');
			render(TrainingPageView, {
				props: { ctx: makeCtx('alphabetical') as unknown as TrainingPageContext, modals: new ModalRegistry() }
			});

			expect(screen.getByRole('button', { name: 'Record class for CPR' })).toBeTruthy();
			expect(screen.queryByRole('button', { name: 'Record class for SHARP' })).toBeNull();
		});

		it('offers Manage types and no columns when every type is archived', () => {
			trainingTypesStore.load([archived], 'org-1');
			render(TrainingPageView, {
				props: { ctx: makeCtx('alphabetical') as unknown as TrainingPageContext, modals: new ModalRegistry() }
			});

			expect(screen.getByRole('button', { name: 'Manage types' })).toBeTruthy();
			expect(screen.queryByRole('button', { name: /^Record class for/ })).toBeNull();
		});
	});

	it.each([
		{ label: 'an empty roster', overrides: { filteredPersonnel: [] }, reason: 'No personnel to export.' },
		{ label: 'no training types', overrides: {}, reason: 'No training types to export.' }
	])('states why Export Excel is disabled for $label', ({ overrides, reason }) => {
		if (reason === 'No training types to export.') trainingTypesStore.load([], 'org-1');

		render(TrainingPageView, {
			props: {
				ctx: makeCtx('alphabetical', overrides) as unknown as TrainingPageContext,
				modals: new ModalRegistry()
			}
		});

		const exportButton = screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;
		expect(exportButton.disabled).toBe(true);
		expect(toolbarDescription(exportButton)).toBe(reason);
	});

	it('retains a failed completion draft in the cell popover and updates the matrix after a successful retry', async () => {
		const saved = {
			id: 'saved-training',
			personnelId: 'person-1',
			trainingTypeId: 'type-1',
			completionDate: '2026-10-25',
			expirationDate: null,
			notes: 'Range qualification',
			certificateUrl: null
		};
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Recording denied' }), { status: 403 }))
			.mockResolvedValueOnce(new Response(JSON.stringify(saved), { status: 201 }));
		vi.stubGlobal('fetch', fetchMock);
		const modals = new ModalRegistry();
		const ctx = new TrainingPageContext(
			{ orgId: 'org-1', orgName: 'Test Org', workspaceReady: true },
			{
				orgId: 'org-1',
				orgUrlSegment: 'org-1',
				...createClientAccess({ membershipRole: 'owner', capabilityMap: createCapabilityMap('configure') })
			},
			vi.fn().mockResolvedValue(true),
			vi.fn().mockResolvedValue(undefined)
		);
		render(TrainingPageView, { props: { ctx, modals } });
		await fireEvent.click(screen.getByLabelText('Smith CPR: No record'));
		const popover = (await screen.findByText('Record · CPR')).closest('form') as HTMLElement;
		await fireEvent.click(within(popover).getByRole('button', { name: /^Add a note/ }));
		await fireEvent.input(within(popover).getByLabelText('Notes'), { target: { value: 'Range qualification' } });
		await fireEvent.click(within(popover).getByRole('button', { name: /^Save/ }));

		expect(await within(popover).findByText('Recording denied')).toBeTruthy();
		expect((within(popover).getByLabelText('Notes') as HTMLTextAreaElement).value).toBe('Range qualification');
		expect(personnelTrainingsStore.items).toEqual([]);
		expect(screen.getByLabelText('Smith CPR: No record')).toBeTruthy();

		await fireEvent.click(within(popover).getByRole('button', { name: /^Save/ }));
		await waitFor(() => expect(screen.queryByText('Record · CPR')).toBeNull());
		expect(screen.getByLabelText('Smith CPR: Current')).toBeTruthy();
		expect(personnelTrainingsStore.items).toEqual([saved]);
		expect(fetchMock).toHaveBeenLastCalledWith(
			'/org/org-1/api/personnel-trainings',
			expect.objectContaining({
				method: 'POST',
				body: JSON.stringify({
					personnelId: 'person-1',
					trainingTypeId: 'type-1',
					completionDate: '2026-10-25',
					expirationDate: null,
					notes: 'Range qualification',
					certificateUrl: null
				})
			})
		);
	});

	it("groups the matrix in the Organization's Group order with Unassigned last when nothing is pinned", () => {
		groupCatalogSnapshots.load(
			[
				{ id: 'group-1', name: 'Alpha', sortOrder: 1, parentId: null, depth: 1 as const },
				{ id: 'group-2', name: 'Bravo', sortOrder: 0, parentId: null, depth: 1 as const }
			],
			'org-1'
		);
		pinnedGroupsSnapshots.load([], 'org-1');
		const unassigned = { ...personnel[0], id: 'person-3', groupId: null, groupName: '' } as Personnel;

		render(TrainingPageView, {
			props: {
				ctx: makeCtx('by-group', { filteredPersonnel: [...personnel, unassigned] }) as unknown as TrainingPageContext,
				modals: new ModalRegistry()
			}
		});

		const headers = [...screen.getByTestId('training-matrix').querySelectorAll('[data-row-group-id]')].map((row) =>
			row.getAttribute('data-row-group-id')
		);
		expect(headers).toEqual(['group-2', 'group-1', '\u0000']);
		expect(screen.getByRole('button', { name: /Unassigned/ }).getAttribute('aria-expanded')).toBe('true');
	});

	it('keeps a real Group named Unassigned apart from People without a Group', () => {
		groupCatalogSnapshots.load(
			[
				{ id: 'group-1', name: 'Unassigned', sortOrder: 0, parentId: null, depth: 1 as const },
				{ id: 'group-2', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const }
			],
			'org-1'
		);
		pinnedGroupsSnapshots.load([], 'org-1');
		const named = { ...personnel[0], id: 'person-3', groupId: 'group-1', groupName: 'Unassigned' } as Personnel;
		const ungrouped = { ...personnel[0], id: 'person-4', groupId: null, groupName: '' } as Personnel;

		render(TrainingPageView, {
			props: {
				ctx: makeCtx('by-group', {
					filteredPersonnel: [ungrouped, named, personnel[1]]
				}) as unknown as TrainingPageContext,
				modals: new ModalRegistry()
			}
		});

		const headers = [...screen.getByTestId('training-matrix').querySelectorAll('[data-row-group-id]')].map((row) =>
			row.getAttribute('data-row-group-id')
		);
		expect(headers).toEqual(['group-1', 'group-2', '\u0000']);
	});

	describe('Manage views', () => {
		function renderWithModals() {
			const modals = new ModalRegistry();
			const ctx = {
				...makeCtx('by-group'),
				trainingConfigureAffordance: { allowed: true },
				saveView: vi.fn(),
				deleteView: vi.fn()
			} as unknown as TrainingPageContext;
			render(TrainingPageView, { props: { ctx, modals } });
			render(TrainingModals, { props: { ctx, modals } });
		}

		it('opens the sheet from More and returns focus to More when it closes', async () => {
			const widths = stubToolbarWidths();
			renderWithModals();
			await widths.foldAll();

			const menu = await openToolbarMore('Training controls');
			await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Manage views' }));
			const sheet = await screen.findByRole('dialog', { name: 'Manage views' });

			await fireEvent.keyDown(sheet, { key: 'Escape' });
			await waitFor(() =>
				expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More Training controls' }))
			);
			expect(screen.queryByRole('dialog', { name: 'Manage views' })).toBeNull();
			expect(goto).not.toHaveBeenCalled();
		});

		const viewFilter = () =>
			within(document.querySelector('[data-toolbar-row]') as HTMLElement).getByLabelText('Training view filter');

		it('opens the sheet from the View menu and returns focus to the View control when it closes', async () => {
			const widths = stubToolbarWidths();
			renderWithModals();
			await widths.layOut(2000);

			const view = viewFilter();
			view.focus();
			await fireEvent.keyDown(view, { key: 'Enter' });
			const option = await screen.findByRole('option', { name: 'Manage views…' });
			await fireEvent.pointerMove(option);
			await fireEvent.pointerUp(option);
			await fireEvent.click(option);
			const sheet = await screen.findByRole('dialog', { name: 'Manage views' });

			await fireEvent.keyDown(sheet, { key: 'Escape' });
			await waitFor(() => expect(document.activeElement).toBe(viewFilter()));
		});

		it('opens the sheet again from the View menu after closing it and keeps the current view shown', async () => {
			const widths = stubToolbarWidths();
			renderWithModals();
			await widths.layOut(2000);

			async function chooseManageViews() {
				const view = viewFilter();
				view.focus();
				await fireEvent.keyDown(view, { key: 'Enter' });
				const option = await screen.findByRole('option', { name: 'Manage views…' });
				await fireEvent.pointerMove(option);
				await fireEvent.pointerUp(option);
				await fireEvent.click(option);
				return screen.findByRole('dialog', { name: 'Manage views' });
			}

			const first = await chooseManageViews();
			await fireEvent.keyDown(first, { key: 'Escape' });
			await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Manage views' })).toBeNull());

			expect(await chooseManageViews()).toBeTruthy();
			expect(viewFilter().textContent).toContain('All trainings');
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

	it('gives someone who can only view the display options in More and no commands', async () => {
		render(TrainingPageView, { props: { ctx: memberContext('view'), modals: new ModalRegistry() } });

		const menu = await openToolbarMore('Training controls');
		expect(
			within(menu)
				.getAllByRole('menuitem')
				.map((item) => item.textContent?.trim())
		).toEqual(['Display']);
		expect(screen.getByRole('link', { name: 'Reports' })).toBeTruthy();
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
		const searchBox = () => screen.getByRole('searchbox', { name: 'Search name, rank, or MOS' });
		const matrixNames = () =>
			[...screen.getByTestId('training-matrix').querySelectorAll('[data-matrix-row] th')].map(
				(header) => header.textContent?.replace(/\s+/g, ' ').trim() ?? ''
			);

		beforeEach(() => personnelTrainingsStore.load([smithRecord, adamsExpired], 'org-1'));

		it('narrows the rows to the search, but not the header counts', async () => {
			const ctx = exportContext();
			ctx.setViewMode('alphabetical');
			render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });
			expect(matrixNames()).toEqual(['SPC Adams, John', 'SGT Smith, Jane']);
			expect(screen.getByText('1 expired')).toBeTruthy();

			await fireEvent.input(searchBox(), { target: { value: 'smith' } });

			await waitFor(() => expect(matrixNames()).toEqual(['SGT Smith, Jane']));
			expect(screen.getByText('1 expired')).toBeTruthy();
		});

		it('finds a Soldier by MOS', async () => {
			const ctx = exportContext();
			ctx.setViewMode('alphabetical');
			render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });

			await fireEvent.input(searchBox(), { target: { value: '11b' } });

			await waitFor(() => expect(matrixNames()).toEqual(['SPC Adams, John']));
		});

		it('keeps the header counts on every person when a Group is selected', async () => {
			const ctx = exportContext();
			ctx.setViewMode('alphabetical');
			ctx.setSelectedGroupId('group-1');
			render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });

			expect(matrixNames()).toEqual(['SGT Smith, Jane']);
			expect(screen.getByText('1 expired')).toBeTruthy();
		});

		it('shows the counts and the matrix when the goal could not be read', () => {
			trainingReadinessSnapshots.load({ readinessGoalPercent: null, readinessAsOf: '2026-10-25' }, 'org-1');
			const ctx = exportContext();
			ctx.setViewMode('alphabetical');
			render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });

			expect(screen.getByText('1 expired')).toBeTruthy();
			expect(matrixNames()).toEqual(['SPC Adams, John', 'SGT Smith, Jane']);
		});

		it('shows the counts skeleton until the reporting day arrives', () => {
			trainingReadinessSnapshots.unload();
			render(TrainingPageView, { props: { ctx: exportContext(), modals: new ModalRegistry() } });

			expect(screen.queryByText(/expired$/)).toBeNull();
			expect(screen.getByRole('status', { name: 'Loading training counts' })).toBeTruthy();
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

	it('shows a download failure and retries successfully through the visible control', async () => {
		const { filenames, createUrl } = captureDownload();
		createUrl.mockImplementationOnce(() => {
			throw new Error('internal module details');
		});
		render(TrainingPageView, { props: { ctx: exportContext(), modals: new ModalRegistry() } });
		await fireEvent.click(screen.getByRole('button', { name: 'Export' }));
		await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
		expect(filenames).toEqual([]);
		await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
		await waitFor(() => expect(filenames).toHaveLength(1));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it.each(['loading', 'stale organization', 'empty roster', 'empty catalog'] as const)(
		'disables export for %s without attempting a download',
		async (condition) => {
			if (condition === 'stale organization') trainingTypesStore.load([trainingType], 'another-org');
			if (condition === 'empty roster') personnelRosterSnapshots.load([], 'org-1');
			if (condition === 'empty catalog') trainingTypesStore.load([], 'org-1');
			const { filenames } = captureDownload();
			const ctx = exportContext('view', 'org-1', undefined, condition !== 'loading');
			render(TrainingPageView, { props: { ctx, modals: new ModalRegistry() } });
			const button = screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;
			expect(button.disabled).toBe(true);
			await fireEvent.click(button);
			expect(filenames).toEqual([]);
		}
	);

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

	describe('toolbar folded into More', () => {
		let widths: ToolbarWidths;

		beforeEach(() => {
			widths = stubToolbarWidths();
		});

		afterEach(() => vi.unstubAllGlobals());

		it('switches the matrix view from its radio group', async () => {
			const ctx = makeCtx('by-group');
			render(TrainingPageView, { props: { ctx: ctx as unknown as TrainingPageContext, modals: new ModalRegistry() } });
			expect(screen.getByRole('button', { name: 'Groups' }).getAttribute('aria-pressed')).toBe('true');
			await widths.foldAll();

			const menu = await openToolbarMore('Training controls');
			const views = within(menu).getByRole('group', { name: 'Training matrix view mode' });
			expect(within(views).getByRole('menuitemradio', { name: 'Groups' }).getAttribute('aria-checked')).toBe('true');
			await fireEvent.click(within(views).getByRole('menuitemradio', { name: 'A–Z' }));

			expect(ctx.setViewMode).toHaveBeenCalledWith('alphabetical');
		});

		it('picks the saved view and the group from their submenus', async () => {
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
			const ctx = makeCtx('by-group');
			render(TrainingPageView, { props: { ctx: ctx as unknown as TrainingPageContext, modals: new ModalRegistry() } });
			await widths.foldAll();

			await openToolbarMore('Training controls');
			await openToolbarSubmenu('View, All trainings');
			await fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Focus' }));
			expect(ctx.setSelectedViewId).toHaveBeenCalledWith('focus');

			await openToolbarMore('Training controls');
			await openToolbarSubmenu('Group, Group: All');
			await fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Bravo' }));
			expect(ctx.setSelectedGroupId).toHaveBeenCalledWith('group-2');
		});

		it('flags a hidden saved view or group filter on More', async () => {
			const ctx = makeCtx('by-group', { selectedGroupId: 'group-1' });
			render(TrainingPageView, { props: { ctx: ctx as unknown as TrainingPageContext, modals: new ModalRegistry() } });
			await widths.foldAll();

			const more = screen.getByRole('button', { name: 'More Training controls' });
			expect(toolbarDescription(more)).toBe('Hidden filters active: Group');
		});

		it('opens Sign-In Rosters and follows Reports from More', async () => {
			const modals = new ModalRegistry();
			const open = vi.spyOn(modals, 'open');
			render(TrainingPageView, {
				props: { ctx: makeCtx('by-group') as unknown as TrainingPageContext, modals }
			});
			await widths.foldAll();

			let menu = await openToolbarMore('Training controls');
			await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Sign-in rosters' }));
			await waitFor(() => expect(open).toHaveBeenCalledWith('sign-in-rosters'));

			await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
			menu = await openToolbarMore('Training controls');
			await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Reports' }));
			await waitFor(() => expect(goto).toHaveBeenCalledWith('/org/org-1/training/reports'));
		});

		it('exports from More with the same busy and disabled states as the row', async () => {
			const { filenames } = captureDownload();
			render(TrainingPageView, { props: { ctx: exportContext(), modals: new ModalRegistry() } });
			await widths.foldAll();

			const menu = await openToolbarMore('Training controls');
			await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export' }));

			await waitFor(() => expect(filenames).toHaveLength(1));
		});

		it('keeps the reason Export Excel is unavailable on its menu item', async () => {
			render(TrainingPageView, {
				props: {
					ctx: makeCtx('alphabetical', { filteredPersonnel: [] }) as unknown as TrainingPageContext,
					modals: new ModalRegistry()
				}
			});
			await widths.foldAll();

			const menu = await openToolbarMore('Training controls');
			const item = within(menu).getByRole('menuitem', { name: 'Export' });
			expect(item.getAttribute('aria-disabled')).toBe('true');
			expect(item.getAttribute('title')).toBe('No personnel to export.');
		});

		it('offers a member without Training configuration no config command anywhere on the toolbar', async () => {
			const ctx = makeCtx('by-group', { canManageConfig: false });
			render(TrainingPageView, { props: { ctx: ctx as unknown as TrainingPageContext, modals: new ModalRegistry() } });
			await widths.foldAll();

			expect(screen.queryByRole('button', { name: 'Manage types' })).toBeNull();
			expect(screen.queryByRole('link', { name: 'Manage types' })).toBeNull();
			const menu = await openToolbarMore('Training controls');
			expect(within(menu).queryByRole('menuitem', { name: 'Manage views' })).toBeNull();
			expect(within(menu).getByRole('menuitem', { name: 'Reports' })).toBeTruthy();
		});
	});
});
