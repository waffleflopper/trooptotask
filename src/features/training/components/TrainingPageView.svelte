<script lang="ts">
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { trainingTypesStore } from '$features/training/stores/trainingTypes.svelte';
	import { trainingViewsStore } from '$features/training/stores/trainingViews.svelte';
	import { personnelTrainingsStore } from '$features/training/stores/personnelTrainings.svelte';
	import { filterColumnsByView } from '$features/training/utils/viewFiltering';
	import { dueSoonByType } from '$features/training/utils/dueSoon';
	import { MATRIX_HORIZON_DAYS } from '$features/training/utils/matrixReadiness';
	import { DEFAULT_TRAINING_READINESS_GOAL_PERCENT } from '$features/organization/contracts';
	import { summarizeTrainingReadiness } from '$features/training/utils/trainingBriefing';
	import { buildTrainingMatrixWorkbook, type TrainingMatrixWorkbookInput } from '../utils/trainingMatrixWorkbook';
	import { downloadBlob } from '$lib/utils/downloadBlob';
	import { workbookBlob } from '$lib/utils/workbook';
	import { formatToday } from '$lib/utils/dates';
	import TrainingMatrix from '$features/training/components/TrainingMatrix.svelte';
	import TrainingPageHeader from '$features/training/components/TrainingPageHeader.svelte';
	import { Button } from '$lib/components/ui/button';
	import { HeaderToolbar } from '$lib/components/patterns/header-toolbar';
	import { IsShortTouch } from '$lib/hooks/is-mobile.svelte';
	import { statusKey } from '$lib/stores/statusKey.svelte';
	import * as Empty from '$lib/components/ui/empty';
	import * as Alert from '$lib/components/ui/alert';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import {
		WorkspaceToolbar,
		type ToolbarItem,
		type ToolbarMenuItem,
		type WorkspaceToolbarProps
	} from '$lib/components/patterns/workspace-toolbar';
	import { pinnedGroupsStore } from '$features/personnel';
	import { groupsStore } from '$features/personnel';
	import {
		buildGroupTree,
		compareRosterBands,
		hasSubGroups,
		type Personnel,
		type RosterBand
	} from '$features/personnel/contracts';
	import { showSubGroups, showSubGroupsToggle } from '$lib/stores/showSubGroups.svelte';
	import type { TrainingPageContext } from '$features/training/contexts/TrainingPageContext.svelte';
	import type { ModalRegistry } from '$lib/web/modalRegistry.svelte';
	import { rosterStore } from '$features/personnel';

	let { ctx, modals }: { ctx: TrainingPageContext; modals: ModalRegistry } = $props();
	const orgUrlSegment = $derived(ctx.orgUrlSegment ?? ctx.orgId);
	type ExportState = { status: 'idle' } | { status: 'exporting' } | { status: 'error'; orgId: string; message: string };
	let exportState = $state<ExportState>({ status: 'idle' });
	let disposed = false;
	onDestroy(() => {
		disposed = true;
	});

	const NO_GROUP = '\u0000';
	const compareBands = $derived(
		compareRosterBands({
			groups: groupsStore.orgId === ctx.orgId ? groupsStore.items : [],
			pinnedGroupIds: pinnedGroupsStore.list
		})
	);
	const bandNames = $derived(new Map(ctx.filteredPersonnel.map((person) => [person.groupId, person.groupName])));
	const band = (key: string): RosterBand =>
		key === NO_GROUP ? { groupId: null, name: '' } : { groupId: key, name: bandNames.get(key) ?? '' };
	const matrixTree = $derived(
		buildGroupTree(groupsStore.orgId === ctx.orgId ? groupsStore.items : [], { pinnedIds: pinnedGroupsStore.list })
	);
	const nestedMatrix = $derived(hasSubGroups(matrixTree) && showSubGroups.current);
	const treeOrder = $derived(new Map(matrixTree.ordered.map((node, index) => [node.id, index])));
	const bandKey = (person: Personnel): string =>
		(nestedMatrix ? person.groupId : (matrixTree.rootOf(person.groupId)?.id ?? person.groupId)) ?? NO_GROUP;
	const bandLabel = (key: string): string => {
		const node = matrixTree.node(key);
		if (node) return node.level === 0 ? matrixTree.label(key) : node.name;
		return key === NO_GROUP ? 'Unassigned' : band(key).name;
	};
	const compareBandKeys = (a: string, b: string): number =>
		(treeOrder.get(a) ?? Infinity) - (treeOrder.get(b) ?? Infinity) || compareBands(band(a), band(b));

	const storesHydratedForOrg = $derived(
		rosterStore.orgId === ctx.orgId &&
			groupsStore.orgId === ctx.orgId &&
			trainingTypesStore.orgId === ctx.orgId &&
			trainingViewsStore.orgId === ctx.orgId &&
			personnelTrainingsStore.orgId === ctx.orgId
	);

	const loading = $derived(!ctx.workspaceReady || !storesHydratedForOrg || ctx.readinessAsOf === '');
	const exportUnavailable = $derived(
		loading || ctx.filteredPersonnel.length === 0 || trainingTypesStore.active.length === 0
	);
	const exportDisabled = $derived(exportUnavailable || exportState.status === 'exporting');
	const exportDisabledReason = $derived.by(() => {
		if (exportState.status === 'exporting') return undefined;
		if (loading) return 'Export unavailable while loading.';
		if (ctx.filteredPersonnel.length === 0) return 'No personnel to export.';
		if (trainingTypesStore.active.length === 0) return 'No training types to export.';
		return undefined;
	});
	const exportError = $derived(
		exportState.status === 'error' && exportState.orgId === ctx.orgId ? exportState.message : null
	);

	async function exportExcel(): Promise<void> {
		if (disposed || !ctx.canViewTraining || exportDisabled) return;
		const orgId = ctx.orgId;
		const exportDate = formatToday();
		const input: TrainingMatrixWorkbookInput = $state.snapshot({
			personnel: ctx.filteredPersonnel,
			groups: ctx.groups,
			trainingTypes: trainingTypesStore.active,
			trainings: personnelTrainingsStore.items,
			exportDate
		});
		function isSnapshotStillAuthorized(): boolean {
			if (disposed || ctx.orgId !== orgId || !ctx.canViewTraining || !storesHydratedForOrg) return false;
			const authorizedIds = new Set(ctx.personnel.map((person) => person.id));
			return input.personnel.every((person) => authorizedIds.has(person.id));
		}
		exportState = { status: 'exporting' };
		try {
			const blob = await workbookBlob(await buildTrainingMatrixWorkbook(input));
			if (!isSnapshotStillAuthorized()) return;
			downloadBlob(blob, `training-matrix-${exportDate}.xlsx`);
		} catch {
			if (isSnapshotStillAuthorized()) {
				exportState = {
					status: 'error',
					orgId,
					message: 'The Excel workbook could not be created. Try again.'
				};
			}
		} finally {
			if (exportState.status === 'exporting') exportState = { status: 'idle' };
		}
	}

	$effect.pre(() => ctx.dropDeletedSelections());
	$effect(() => ctx.syncGroupParam());

	const activeView = $derived(ctx.selectedViewId ? (trainingViewsStore.getById(ctx.selectedViewId) ?? null) : null);

	const filteredTypes = $derived(filterColumnsByView(trainingTypesStore.active, activeView));
	const dueSoon = $derived(
		loading ? [] : dueSoonByType(ctx.filteredPersonnel, filteredTypes, personnelTrainingsStore.items, ctx.readinessAsOf)
	);
	const dueSoonCount = $derived(dueSoon.reduce((sum, entry) => sum + entry.people.length, 0));

	const readinessSummary = $derived(
		loading
			? null
			: summarizeTrainingReadiness({
					personnel: ctx.personnel,
					types: filterColumnsByView(trainingTypesStore.active, null),
					records: personnelTrainingsStore.items,
					asOf: ctx.readinessAsOf,
					horizonDays: MATRIX_HORIZON_DAYS,
					goalPercent: ctx.readinessGoalPercent ?? DEFAULT_TRAINING_READINESS_GOAL_PERCENT
				})
	);

	const MANAGE_VIEWS = '\u0000manage-views';
	let pageRoot = $state<HTMLElement | null>(null);
	function toolbarControlOrMore(id: string): HTMLElement | null {
		const row = pageRoot?.querySelector('[data-toolbar-row]');
		return (
			row?.querySelector<HTMLElement>(`[data-toolbar-item="${id}"] button`) ??
			row?.querySelector<HTMLElement>('[data-toolbar-more] button') ??
			null
		);
	}
	function openManageViews(openerId: string) {
		modals.open('manage-views', { returnFocusTo: () => toolbarControlOrMore(openerId) });
	}
	const trainingViewOptions = $derived([
		{ value: '', label: 'All trainings' },
		...trainingViewsStore.items.map((view) => ({ value: view.id, label: view.name })),
		...(ctx.canManageConfig ? [{ value: MANAGE_VIEWS, label: 'Manage views…' }] : [])
	]);
	const groupFilterOptions = $derived([...ctx.groupFilterOptions]);
	const currentMarkOptions = [
		{ value: 'date', label: 'Date' },
		{ value: 'check', label: 'Check mark' },
		{ value: 'blank', label: 'Blank' }
	];
	const shortTouch = new IsShortTouch();
	const displayOptions = $derived<ToolbarMenuItem[]>([
		...(shortTouch.current
			? [
					{
						kind: 'toggle' as const,
						id: 'show-status-key',
						label: 'Show status key',
						pressed: statusKey.shown,
						onPressedChange: (pressed: boolean) => (statusKey.shown = pressed)
					}
				]
			: []),
		...(ctx.viewMode === 'by-group' && hasSubGroups(matrixTree) ? [showSubGroupsToggle()] : []),
		{
			kind: 'toggle',
			id: 'color-all',
			label: 'Color every status',
			pressed: ctx.matrixDisplay.matrixColorAll,
			onPressedChange: (pressed) => ctx.setMatrixDisplay({ matrixColorAll: pressed })
		},
		{
			kind: 'toggle',
			id: 'needs-action-only',
			label: 'Only Soldiers needing action',
			pressed: ctx.matrixDisplay.matrixNeedsActionOnly,
			onPressedChange: (pressed) => ctx.setMatrixDisplay({ matrixNeedsActionOnly: pressed })
		},
		{
			kind: 'select',
			id: 'current-mark',
			label: 'Current cells show',
			options: currentMarkOptions,
			value: ctx.matrixDisplay.matrixCurrentMark,
			onValueChange: (value) => {
				if (value === 'date' || value === 'check' || value === 'blank')
					ctx.setMatrixDisplay({ matrixCurrentMark: value });
			}
		}
	]);
	const matrixViewOptions = [
		{ value: 'alphabetical', label: 'A–Z' },
		{ value: 'by-group', label: 'Groups' }
	];
	const toolbarItems = $derived.by<ToolbarItem[]>(() => {
		const items: ToolbarItem[] = [
			{
				kind: 'view',
				id: 'matrix-view',
				label: 'Training matrix view mode',
				options: matrixViewOptions,
				value: ctx.viewMode,
				onValueChange: (value) => {
					if (value === 'alphabetical' || value === 'by-group') ctx.setViewMode(value);
				}
			},
			{
				kind: 'select',
				id: 'training-view',
				label: 'View',
				ariaLabel: 'Training view filter',
				options: trainingViewOptions,
				value: ctx.selectedViewId ?? '',
				defaultValue: '',
				onValueChange: (value) => {
					if (value === MANAGE_VIEWS) openManageViews('training-view');
					else ctx.setSelectedViewId(value || null);
				}
			},
			{
				kind: 'select',
				id: 'group',
				label: 'Group',
				ariaLabel: 'Training group filter',
				options: groupFilterOptions,
				value: ctx.selectedGroupId,
				defaultValue: '',
				onValueChange: (value) => ctx.setSelectedGroupId(value)
			},
			{
				kind: 'action',
				id: 'export-excel',
				label: exportState.status === 'exporting' ? 'Exporting...' : 'Export',
				onclick: () => void exportExcel(),
				icon: 'download',
				loading: exportState.status === 'exporting',
				disabled: exportUnavailable,
				disabledReason: exportDisabledReason
			},
			{
				kind: 'action',
				id: 'due-soon',
				label: 'Due soon',
				onclick: () => modals.open('due-soon', { read: () => ({ loading, dueSoon }) }),
				icon: 'clipboard-check',
				badge: { count: dueSoonCount, label: 'Soldiers due soon' }
			},
			{
				kind: 'action',
				id: 'sign-in-rosters',
				label: 'Sign-in rosters',
				onclick: () => modals.open('sign-in-rosters'),
				icon: 'clipboard-list'
			},
			{
				kind: 'action',
				id: 'reports',
				label: 'Reports',
				href: `/org/${orgUrlSegment}/training/reports`,
				icon: 'chart'
			},
			{
				kind: 'action',
				id: 'matrix-display',
				label: 'Display',
				icon: 'sliders',
				menuItems: displayOptions,
				menuOnly: true
			}
		];

		if (ctx.canRecordTraining) {
			items.push({
				kind: 'action',
				id: 'import',
				label: 'Import',
				href: `/org/${orgUrlSegment}/training/import`,
				icon: 'upload',
				menuOnly: true
			});
		}
		if (ctx.canManageConfig) {
			items.push(
				{
					kind: 'action',
					id: 'manage-views',
					label: 'Manage views',
					onclick: () => openManageViews('manage-views'),
					icon: 'settings',
					menuOnly: true
				},
				{
					kind: 'action',
					id: 'manage-types',
					label: 'Manage types',
					href: `/org/${orgUrlSegment}/training/types`,
					icon: 'book-open',
					menuOnly: true
				}
			);
		}
		return items;
	});

	// A phone on its side puts the toolbar in the header; the search folds to an icon there, it never takes a row of its own.
	/** Room for the view switch, the search icon and More. */
	const TRAINING_TOOLBAR_REM = 14;
	const SEARCH_STACK_WIDTH = 480;
	const toolbarSearch = $derived({
		label: 'Search name, rank, or MOS',
		placeholder: 'Search name, rank, MOS',
		value: ctx.searchQuery,
		onValueChange: (value) => (ctx.searchQuery = value),
		stackBelow: shortTouch.current ? undefined : SEARCH_STACK_WIDTH
	} satisfies NonNullable<WorkspaceToolbarProps['search']>);
</script>

<div
	bind:this={pageRoot}
	class="flex h-full min-h-0 flex-col overflow-y-auto bg-background max-md:h-auto max-md:overflow-visible"
>
	<div
		class="flex min-h-full flex-1 flex-col gap-4 px-6 pt-4 pb-5 max-md:pb-0 max-sm:p-3 short-touch:gap-1 short-touch:px-3 short-touch:pt-1"
	>
		<TrainingPageHeader summary={readinessSummary} />

		<HeaderToolbar needsRem={TRAINING_TOOLBAR_REM}>
			<WorkspaceToolbar ariaLabel="Training controls" items={toolbarItems} search={toolbarSearch} />
		</HeaderToolbar>

		{#if exportError}
			<Alert.Root variant="destructive">
				<Alert.Title>Unable to export the workbook</Alert.Title>
				<Alert.Description>{exportError}</Alert.Description>
				<Alert.Action>
					<Button type="button" variant="destructive" size="sm" onclick={exportExcel} disabled={exportDisabled}>
						Retry
					</Button>
				</Alert.Action>
			</Alert.Root>
		{/if}

		{#if loading}
			<div
				class="grid min-h-112 flex-1 content-start gap-2 overflow-hidden rounded-lg border border-border bg-card p-3"
				role="status"
				aria-live="polite"
				aria-label="Loading training matrix"
				data-testid="skeleton-grid"
			>
				<div class="flex gap-2">
					{#each Array.from({ length: 6 }) as _, index (index)}
						<Skeleton class="h-8 w-28" />
					{/each}
				</div>
				{#each Array.from({ length: 8 }) as _, rowIndex (rowIndex)}
					<div class="flex gap-2">
						{#each Array.from({ length: 6 }) as _, colIndex (`${rowIndex}-${colIndex}`)}
							<Skeleton class="h-9 w-28" />
						{/each}
					</div>
				{/each}
			</div>
		{:else if trainingTypesStore.active.length === 0}
			<Empty.Root>
				<Empty.Header>
					<Empty.Title>No training types defined yet.</Empty.Title>
				</Empty.Header>
				{#if ctx.canManageConfig}
					<Empty.Content>
						<Button onclick={() => goto(resolve(`/org/${orgUrlSegment}/training/types` as '/'))}>Manage types</Button>
					</Empty.Content>
				{/if}
			</Empty.Root>
		{:else if ctx.filteredPersonnel.length === 0}
			<Empty.Root>
				<Empty.Header>
					<Empty.Title>No personnel found.</Empty.Title>
				</Empty.Header>
			</Empty.Root>
		{:else}
			<div class="min-h-112 flex-1 max-md:min-h-0 max-md:flex-none" data-testid="training-matrix">
				<TrainingMatrix
					personnel={ctx.filteredPersonnel}
					trainingTypes={filteredTypes}
					trainings={personnelTrainingsStore.items}
					title={activeView?.name ?? 'All trainings'}
					orgId={ctx.orgId}
					asOf={ctx.readinessAsOf}
					goalPercent={ctx.readinessGoalPercent}
					onRecord={ctx.canRecordTraining ? ctx.handleSaveTraining.bind(ctx) : undefined}
					onExempt={ctx.trainingConfigureAffordance.allowed ? ctx.handleToggleExempt.bind(ctx) : undefined}
					onRecordClass={ctx.canRecordTraining ? (type) => modals.open('record-class', { typeId: type.id }) : undefined}
					onPersonClick={ctx.canRecordTraining ? ctx.handlePersonClick.bind(ctx) : undefined}
					onRowOrderChange={(ids) => (ctx.rowOrder = ids)}
					display={ctx.matrixDisplay}
					groupBy={ctx.viewMode === 'by-group'
						? { key: bandKey, label: bandLabel, compare: compareBandKeys }
						: undefined}
					groupTree={ctx.viewMode === 'by-group' && nestedMatrix ? matrixTree : undefined}
				/>
			</div>
		{/if}
	</div>
</div>
