<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { MediaQuery, SvelteMap, SvelteSet } from 'svelte/reactivity';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { evaluateUpcomingLosses, type Band, type GroupTree, type Personnel } from '$features/personnel/contracts';
	import {
		DEFAULT_LOSS_WARNING_WINDOW_DAYS,
		DEFAULT_TRAINING_READINESS_GOAL_PERCENT
	} from '$features/organization/contracts';
	import type {
		TrainingType,
		PersonnelTraining,
		TrainingRecordSave,
		TrainingStatus
	} from '$features/training/training.types';
	import type { TrainingMatrixDisplay } from '$features/training/contracts';
	import {
		getTrainingStatus,
		TRAINING_STATUS_SORT_ORDER,
		type TrainingStatusInfo
	} from '$features/training/utils/trainingStatus';
	import {
		getCellDisplayText,
		getCellStatusLabel,
		getColumnIntervalLabel
	} from '$features/training/utils/cellDisplayText';
	import { BRIEFING_BAND_TIER } from '$features/training/utils/briefingBandTier';
	import { MATRIX_HORIZON_DAYS as HORIZON_DAYS } from '$features/training/utils/matrixReadiness';
	import { trainingMatrixGaps, type TrainingMatrixGaps } from '$features/training/utils/trainingBriefing';
	import * as OperationalMatrix from '$lib/components/ui/operational-matrix';
	import * as Popover from '$lib/components/ui/popover';
	import { formatReadinessBandPercent, readinessBandTone } from '$lib/components/patterns/readiness-band/index.js';
	import type { ColumnDef, GroupDef } from '$lib/components/ui/data-table';
	import { useDataTable } from '$lib/components/ui/data-table';
	import { pageFirst } from '$lib/components/ui/virtual-list';
	import ClipboardCheckIcon from '@lucide/svelte/icons/clipboard-check';
	import { Button } from '$lib/components/ui/button';
	import TrainingCellPopover from './TrainingCellPopover.svelte';
	import TrainingMatrixCell, { trainingMatrixCellClass } from './TrainingMatrixCell.svelte';

	interface Props {
		personnel: Personnel[];
		trainingTypes: TrainingType[];
		trainings: PersonnelTraining[];
		title: string;
		orgId: string;
		asOf: string;
		goalPercent: number | null;
		onRecord?: (data: TrainingRecordSave) => void | Promise<void>;
		onExempt?: (typeId: string, personId: string, exempt: boolean) => Promise<boolean>;
		onRecordClass?: (type: TrainingType) => void;
		onPersonClick?: (person: Personnel, opener: HTMLElement | null) => void;
		onRowOrderChange?: (personnelIds: string[]) => void;
		groupBy?: GroupDef<Personnel>;
		groupTree?: GroupTree;
		display?: TrainingMatrixDisplay;
	}

	interface TrainingCellMetadata {
		training: PersonnelTraining | undefined;
		statusInfo: TrainingStatusInfo;
		displayText: string;
	}

	type MatrixRow = OperationalMatrix.OperationalMatrixRow & {
		meta: {
			person: Personnel;
			rank: string;
			group: string;
		};
	};

	type MatrixColumn = OperationalMatrix.OperationalMatrixColumn & {
		meta: {
			type: TrainingType;
			color: string;
		};
	};

	let {
		personnel,
		trainingTypes,
		trainings,
		title,
		orgId,
		asOf,
		goalPercent,
		onRecord,
		onExempt,
		onRecordClass,
		onPersonClick,
		onRowOrderChange,
		groupBy,
		groupTree,
		display = { matrixColorAll: false, matrixCurrentMark: 'date', matrixNeedsActionOnly: false }
	}: Props = $props();

	const NEEDS_ACTION = new Set<TrainingStatus>(['expired', 'warning-orange', 'warning-yellow', 'not-completed']);

	const needsAction = (person: Personnel) =>
		trainingTypes.some((type) => NEEDS_ACTION.has(getCellMetadata(person, type).statusInfo.status));

	const filterKey = $derived(
		display.matrixNeedsActionOnly
			? `${personnel.map((person) => person.id).join()}|${trainingTypes.map((type) => type.id).join()}`
			: null
	);
	const keptIds = $derived.by(() =>
		filterKey === null
			? null
			: untrack(() => new Set(personnel.filter((person) => needsAction(person)).map((person) => person.id)))
	);
	const needingAction = $derived(keptIds ? personnel.filter((person) => needsAction(person)) : []);
	const shownPersonnel = $derived.by(() => {
		if (!keptIds) return personnel;
		const live = new Set(needingAction.map((person) => person.id));
		return personnel.filter((person) => live.has(person.id) || keptIds.has(person.id));
	});

	const columns: ColumnDef<Personnel>[] = [
		{
			key: 'name',
			header: 'Name',
			value: (p) => `${p.lastName}, ${p.firstName}`,
			compare: (a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)
		}
	];

	const table = useDataTable({
		data: () => shownPersonnel,
		columns,
		initialSortKey: 'name',
		groupBy: () => groupBy,
		resolveColumn: (key) => {
			const type = trainingTypes.find((t) => t.id === key);
			if (!type) return undefined;
			const status = (p: Personnel) => getCellMetadata(p, type).statusInfo.status;
			let ranks: Map<string, { order: number; days: number }> | undefined;
			const rank = (p: Personnel) => {
				ranks ??= new Map(
					shownPersonnel.map((person) => {
						const { status, daysUntilExpiration } = getCellMetadata(person, type).statusInfo;
						return [person.id, { order: TRAINING_STATUS_SORT_ORDER[status], days: daysUntilExpiration ?? Infinity }];
					})
				);
				return ranks.get(p.id) ?? { order: 0, days: Infinity };
			};
			return {
				key: type.id,
				header: type.name,
				value: status,
				compare: (a: Personnel, b: Personnel) => {
					const left = rank(a);
					const right = rank(b);
					return left.order - right.order || (left.days === right.days ? 0 : left.days < right.days ? -1 : 1);
				}
			};
		}
	});

	function sortIndicator(key: string): string {
		if (table.sortKey !== key) return '';
		return table.sortDirection === 'asc' ? ' ▲' : ' ▼';
	}

	function ariaSort(key: string): 'ascending' | 'descending' | 'none' {
		if (table.sortKey !== key) return 'none';
		return table.sortDirection === 'asc' ? 'ascending' : 'descending';
	}

	function createTrainingKey(personnelId: string, typeId: string): string {
		return `${personnelId}-${typeId}`;
	}

	const trainingLookup = $derived.by(() => {
		const map = new SvelteMap<string, PersonnelTraining>();
		for (const t of trainings) {
			map.set(createTrainingKey(t.personnelId, t.trainingTypeId), t);
		}
		return map;
	});

	function getCellMetadata(person: Personnel, type: TrainingType): TrainingCellMetadata {
		const training = trainingLookup.get(createTrainingKey(person.id, type.id));
		const statusInfo = getTrainingStatus(training, type, person, asOf);
		return {
			training,
			statusInfo,
			displayText: getCellDisplayText(statusInfo, training, type, display.matrixCurrentMark)
		};
	}

	const matrixColumns = $derived<MatrixColumn[]>(
		trainingTypes.map((type) => ({
			id: type.id,
			label: type.name,
			meta: {
				type,
				color: type.color
			}
		}))
	);

	function toMatrixRow(person: Personnel): MatrixRow {
		return {
			id: person.id,
			label: `${person.lastName}, ${person.firstName}`,
			meta: {
				person,
				rank: person.rank,
				group: person.groupName || 'Unassigned'
			}
		};
	}

	const trainingsByPerson = $derived(Map.groupBy(trainings, (training) => training.personnelId));

	function gapsFor(people: Personnel[]): TrainingMatrixGaps {
		return trainingMatrixGaps({
			personnel: people,
			types: trainingTypes,
			records: people.flatMap((person) => trainingsByPerson.get(person.id) ?? []),
			asOf,
			horizonDays: HORIZON_DAYS,
			goalPercent: goalPercent ?? DEFAULT_TRAINING_READINESS_GOAL_PERCENT
		});
	}

	interface MatrixBand {
		key: string;
		label: string;
		level: number;
		rows: Personnel[];
		shown: number;
		members: Personnel[];
		collapsed: boolean;
	}

	const groupMembers = $derived(groupBy ? Map.groupBy(personnel, groupBy.key) : new Map<string, Personnel[]>());
	const collapsedBands = new SvelteSet<string>();
	const bands = $derived.by((): MatrixBand[] => {
		const flat = (group: (typeof table.groups)[number]): MatrixBand => ({
			key: group.key,
			label: group.label,
			level: 0,
			rows: group.rows,
			shown: group.rows.length,
			members: groupMembers.get(group.key) ?? group.rows,
			collapsed: group.collapsed
		});
		if (!groupTree) return table.groups.map(flat);
		const rowsByKey = new Map(table.groups.map((group) => [group.key, group.rows]));
		const out: MatrixBand[] = [];
		const visit = (band: Band<Personnel>) => {
			const { node } = band;
			const collapsed = collapsedBands.has(node.id);
			out.push({
				key: node.id,
				label: node.level === 0 ? groupTree.label(node.id) : node.name,
				level: node.level,
				rows: rowsByKey.get(node.id) ?? [],
				shown: band.count,
				members: personnel.filter((person) => groupTree.contains(node.id, person.groupId)),
				collapsed
			});
			if (!collapsed) band.children.forEach(visit);
		};
		groupTree.bands(shownPersonnel, (person) => person.groupId).forEach(visit);
		out.push(...table.groups.filter((group) => !groupTree.node(group.key)).map(flat));
		return out;
	});

	function toggleBand(key: string) {
		if (!groupTree?.node(key)) table.toggleGroup(key);
		else if (collapsedBands.has(key)) collapsedBands.delete(key);
		else collapsedBands.add(key);
	}

	const groupGaps = $derived(new Map(bands.map((band) => [band.key, gapsFor(band.members)])));
	const bandByKey = $derived(new Map(bands.map((band) => [band.key, band])));

	const departureTags = $derived(
		new Map(
			evaluateUpcomingLosses(personnel, DEFAULT_LOSS_WARNING_WINDOW_DAYS, asOf).map((loss) => [
				loss.personId,
				loss.triggerType === 'ETS' ? 'ETS' : 'PCS'
			])
		)
	);

	// Screens under 640px wide, held either way, get 2.75rem rows for the two-line name. `max-sm:h-11` on the cell is the
	// same height, and the query is Tailwind's `max-sm`, so the CSS row and the window math flip together.
	const narrowScreen = new MediaQuery('(width < 40rem)', false);
	const rowHeightRem = $derived(narrowScreen.current ? 2.75 : 2.5);
	const GROUP_BORDER_PX = 1;
	const GROUP_HEIGHT_REM = 2;
	const FALLBACK_VIEWPORT_HEIGHT = 640;
	const OVERSCAN_ROWS = 8;
	const HEADER_ROW_COUNT = 1;

	let remPx = $state(16);
	const rowHeight = $derived(rowHeightRem * remPx);
	const groupHeight = $derived(GROUP_HEIGHT_REM * remPx + GROUP_BORDER_PX);

	onMount(() => {
		remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
	});

	function rowItem(person: Personnel): OperationalMatrix.VirtualMatrixItem<MatrixRow> {
		return { kind: 'row', key: person.id, row: toMatrixRow(person), height: rowHeight };
	}

	let scrollTop = $state(0);
	let scrolledToEnd = false;
	let measuredViewportHeight = $state(0);
	let focusedRowId = $state<string | null>(null);
	let pinnedRowId = $state<string | null>(null);

	function trackFocus(event: FocusEvent) {
		const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-matrix-row]') : null;
		focusedRowId = row?.dataset.rowId ?? null;
	}

	function releaseFocus(event: FocusEvent & { currentTarget: HTMLElement }) {
		const next = event.relatedTarget;
		if (!(next instanceof Node) || !event.currentTarget.contains(next)) focusedRowId = null;
	}

	type RecordTarget = { personId: string; typeId: string };
	let matrixElement = $state<HTMLElement | null>(null);
	let recordTarget = $state<RecordTarget | null>(null);
	let anchorElement = $state<HTMLElement | null>(null);
	let returnTarget: RecordTarget | null = null;
	let returnFocus = true;

	function findCell(target: RecordTarget): HTMLElement | null {
		const cells = matrixElement?.querySelectorAll<HTMLElement>('[data-matrix-cell]') ?? [];
		return (
			[...cells].find((cell) => cell.dataset.rowId === target.personId && cell.dataset.columnId === target.typeId) ??
			null
		);
	}

	let recordSnapshot = $state.raw<{
		person: Personnel;
		type: TrainingType;
		training: PersonnelTraining | undefined;
		statusInfo: TrainingStatusInfo;
	} | null>(null);

	function openRecord(person: Personnel, type: TrainingType) {
		const target = { personId: person.id, typeId: type.id };
		const { training, statusInfo } = getCellMetadata(person, type);
		anchorElement = findCell(target);
		returnTarget = target;
		returnFocus = true;
		pinnedRowId = person.id;
		recordSnapshot = { person, type, training, statusInfo };
		recordTarget = target;
	}

	function closeRecord() {
		recordTarget = null;
	}

	function restoreCellFocus(event: Event) {
		event.preventDefault();
		if (recordTarget !== null) return;
		if (returnFocus && returnTarget) findCell(returnTarget)?.querySelector<HTMLElement>('button')?.focus();
		pinnedRowId = null;
	}

	async function openPersonRecord(person: Personnel) {
		returnFocus = false;
		const target = returnTarget;
		recordTarget = null;
		await tick();
		const cellButton = target ? (findCell(target)?.querySelector<HTMLElement>('button') ?? null) : null;
		cellButton?.focus();
		pinnedRowId = null;
		onPersonClick?.(person, cellButton);
	}

	const matrixRows = $derived<MatrixRow[]>(table.rows.map(toMatrixRow));
	const virtualItems = $derived<OperationalMatrix.VirtualMatrixItem<MatrixRow>[]>(
		bands.length === 0
			? table.rows.map(rowItem)
			: bands.flatMap((band) => [
					{
						kind: 'group' as const,
						key: `group:${band.key}`,
						group: {
							id: band.key,
							label: band.label,
							rowIds: band.rows.map((person) => person.id),
							collapsed: band.collapsed
						},
						height: groupHeight
					},
					...(band.collapsed ? [] : band.rows.map(rowItem))
				])
	);
	$effect(() => {
		onRowOrderChange?.(virtualItems.flatMap((item) => (item.kind === 'row' ? [item.key] : [])));
	});
	const virtualWindow = $derived(
		OperationalMatrix.buildVirtualMatrixWindow(virtualItems, {
			scrollTop,
			viewportHeight: measuredViewportHeight || FALLBACK_VIEWPORT_HEIGHT,
			overscanPx: rowHeight * OVERSCAN_ROWS,
			pinnedKey: pinnedRowId ?? focusedRowId
		})
	);
	const totalColumns = $derived(matrixColumns.length + 1);

	function trackScroll(grid: HTMLElement) {
		scrollTop = grid.scrollTop;
		scrolledToEnd = grid.scrollTop > 0 && grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 1;
	}

	// Rows change height when the screen crosses 640px or the text size changes. Keep the person at the top of the grid,
	// and how far into their row the view is, instead of the pixel offset. The grid stays at its end if it was there.
	let placed: { items: typeof virtualItems; size: string } | null = null;
	$effect(() => {
		const items = virtualItems;
		const size = `${rowHeight}/${groupHeight}`;
		untrack(() => {
			const before = placed;
			placed = { items, size };
			const grid = matrixElement?.querySelector<HTMLElement>('[data-matrix-viewport]');
			if (!before || before.size === size || !grid) return;
			const anchor = OperationalMatrix.anchorAt(before.items, scrollTop);
			const target = scrolledToEnd ? grid.scrollHeight : anchor && OperationalMatrix.scrollTopAt(items, anchor);
			if (target === null) return;
			grid.scrollTop = target;
			trackScroll(grid);
		});
	});

	const legendItems: Array<{ status: TrainingStatus; label: string; sample: string }> = [
		{ status: 'warning-yellow', label: 'Expiring soon', sample: '' },
		{ status: 'warning-orange', label: 'Expiring', sample: '' },
		{ status: 'expired', label: 'Expired', sample: '' },
		{ status: 'not-completed', label: 'No record', sample: '' },
		{ status: 'not-required', label: 'Not required', sample: '—' },
		{ status: 'exempt', label: 'Exempt', sample: '' }
	];
</script>

{#snippet gapCell(gap: TrainingMatrixGaps['byType'][string] | undefined)}
	{#if gap && (gap.notReady > 0 || gap.lapsing > 0)}
		<span class="flex items-center justify-center gap-1.5 text-xs font-semibold">
			{#if gap.notReady > 0}
				<span class="text-danger-foreground">{gap.notReady}&#32;<span class="sr-only">not ready</span></span>
			{/if}
			{#if gap.lapsing > 0}
				<span class="text-warning-foreground"
					>+{gap.lapsing}&#32;<span class="sr-only">lapsing in {HORIZON_DAYS} days</span></span
				>
			{/if}
		</span>
	{/if}
{/snippet}

{#snippet personLabel(row: MatrixRow, tag: string | undefined)}
	<span class="w-8 shrink-0 font-mono text-xs font-medium text-muted-foreground max-sm:w-auto max-sm:truncate"
		>{row.meta.rank}</span
	>
	<span class="min-w-0 truncate text-xs text-muted-foreground sm:hidden">{row.meta.person.firstName}</span>
	<span class="truncate text-sm font-medium max-sm:hidden">{row.label}</span>
	<span class="truncate text-sm font-medium max-sm:col-span-3 max-sm:row-start-2 sm:hidden"
		>{row.meta.person.lastName}</span
	>
	{#if tag}
		<span
			class="shrink-0 rounded-sm border border-border px-1 font-mono text-xs text-muted-foreground max-sm:col-start-3 max-sm:row-start-1"
		>
			{tag}
		</span>
	{/if}
{/snippet}

{#snippet matrixRow(row: MatrixRow, virtualIndex: number)}
	<OperationalMatrix.Row {row} virtualIndex={virtualIndex + HEADER_ROW_COUNT}>
		<OperationalMatrix.RowHeader {row} sticky snug class="w-30 max-w-30 min-w-30 sm:w-48 sm:max-w-48 sm:min-w-48">
			{@const tag = departureTags.get(row.id)}
			{#if onPersonClick}
				<Button
					variant="cell"
					size="none"
					class="w-full min-w-0 justify-start text-left"
					data-person-opener={row.id}
					onclick={(event) => onPersonClick?.(row.meta.person, event.currentTarget)}
				>
					<span
						class="flex min-w-0 flex-1 items-center gap-2 max-sm:grid max-sm:grid-cols-[minmax(0,max-content)_minmax(0,1fr)_auto] max-sm:items-baseline max-sm:gap-x-1 max-sm:gap-y-0 sm:gap-4"
					>
						{@render personLabel(row, tag)}
					</span>
				</Button>
			{:else}
				<span
					class="flex items-baseline gap-2 text-foreground max-sm:grid max-sm:grid-cols-[minmax(0,max-content)_minmax(0,1fr)_auto] max-sm:gap-x-1 max-sm:gap-y-0 sm:gap-4"
				>
					{@render personLabel(row, tag)}
				</span>
			{/if}
		</OperationalMatrix.RowHeader>

		{#each matrixColumns as column (column.id)}
			{@const cell = getCellMetadata(row.meta.person, column.meta.type)}
			<OperationalMatrix.Cell
				{row}
				{column}
				ariaLabel={`${row.meta.person.lastName} ${column.label}: ${getCellStatusLabel(cell.statusInfo)}`}
				onSelect={onRecord ? () => openRecord(row.meta.person, column.meta.type) : undefined}
				class="min-w-15 max-sm:h-11 sm:min-w-32"
			>
				<TrainingMatrixCell
					status={cell.statusInfo.status}
					label={cell.displayText}
					srLabel={getCellStatusLabel(cell.statusInfo)}
					colorAll={display.matrixColorAll}
					class={cell.statusInfo.status === 'current' && display.matrixCurrentMark === 'check'
						? 'text-sm font-bold'
						: undefined}
				/>
			</OperationalMatrix.Cell>
		{/each}
	</OperationalMatrix.Row>
{/snippet}

<div bind:this={matrixElement} class="contents">
	<OperationalMatrix.Root
		rows={matrixRows}
		columns={matrixColumns}
		class="h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]"
	>
		<div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
			<div class="flex min-w-0 flex-wrap items-baseline gap-x-3">
				<h2 class="font-heading text-xl font-semibold tracking-tight">{title}</h2>
				<p class="font-mono text-xs text-muted-foreground">
					{display.matrixNeedsActionOnly
						? `${needingAction.length} of ${personnel.length} need action`
						: `${personnel.length} personnel`} × {trainingTypes.length} types · {groupBy ? 'by group' : 'A–Z'}
				</p>
			</div>
			<ul class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label="Status legend">
				{#each legendItems as item (item.status)}
					<li class="flex items-center gap-1.5">
						{#if item.status === 'exempt'}
							<span class={['px-1 font-mono text-xs', trainingMatrixCellClass(item.status, display.matrixColorAll)]}
								>{item.label}</span
							>
						{:else}
							<span
								class={[
									'inline-flex h-4 min-w-5 items-center justify-center px-1 font-mono text-xs',
									trainingMatrixCellClass(item.status, display.matrixColorAll)
								]}
								aria-hidden="true">{item.sample}</span
							>
							{item.label}
						{/if}
					</li>
				{/each}
			</ul>
		</div>

		<OperationalMatrix.Viewport
			ariaLabel="Training matrix viewport"
			class="h-full min-h-0 max-md:h-auto max-md:max-fill-below-header max-md:data-page-first:overflow-y-hidden"
			{@attach pageFirst}
			virtualized
			onViewportHeightChange={(height) => (measuredViewportHeight = height)}
			onscroll={(event) => trackScroll(event.currentTarget)}
			onfocusin={trackFocus}
			onfocusout={releaseFocus}
		>
			<OperationalMatrix.Table
				ariaLabel="Training status matrix"
				aria-rowcount={virtualItems.length + HEADER_ROW_COUNT}
				class="min-w-max table-fixed"
			>
				<OperationalMatrix.Header>
					<OperationalMatrix.HeaderRow aria-rowindex={1}>
						<OperationalMatrix.CornerCell
							sticky
							snug
							class="w-30 min-w-30 sm:w-48 sm:min-w-48"
							aria-sort={ariaSort('name')}
						>
							<Button variant="ghost" size="none" onclick={() => table.toggleSort('name')}>
								<span class="eyebrow flex items-center gap-2">
									<span>Personnel<span aria-hidden="true">{sortIndicator('name')}</span></span>
									<span class="font-normal tracking-normal">{shownPersonnel.length}</span>
								</span>
							</Button>
						</OperationalMatrix.CornerCell>
						{#each matrixColumns as column (column.id)}
							<OperationalMatrix.ColumnHeader
								{column}
								sticky
								snug
								class="h-16 w-15 min-w-15 sm:w-32 sm:min-w-32"
								aria-sort={ariaSort(column.id)}
							>
								<Button
									variant="ghost"
									size="none"
									class="h-full w-full text-center whitespace-normal pointer-coarse:h-auto pointer-coarse:min-h-11"
									onclick={() => table.toggleSort(column.id)}
								>
									<span class="flex min-w-0 flex-col items-center gap-0.5 px-1 max-sm:px-0">
										<span class="flex min-w-0 items-start gap-1.5 max-sm:flex-col max-sm:items-center max-sm:gap-0.5">
											<span
												class="mt-1 size-2 shrink-0 rounded-sm bg-(--type-color)"
												style:--type-color={column.meta.color}
												aria-hidden="true"
											></span>
											<span
												class="line-clamp-2 font-sans text-xs font-bold tracking-normal text-foreground normal-case max-sm:line-clamp-3 max-sm:font-heading max-sm:leading-3.5 max-sm:font-semibold"
											>
												{column.label}<span aria-hidden="true">{sortIndicator(column.id)}</span>
											</span>
										</span>
										<span class="eyebrow">
											{getColumnIntervalLabel(column.meta.type)}
										</span>
									</span>
								</Button>
								{#if onRecordClass}
									<Button
										variant="ghost"
										size="icon-sm"
										class="absolute right-0.5 bottom-0.5 pointer-coarse:static pointer-coarse:w-full"
										aria-label="Record class for {column.label}"
										title="Record class"
										onclick={() => onRecordClass(column.meta.type)}
									>
										<ClipboardCheckIcon aria-hidden="true" />
									</Button>
								{/if}
							</OperationalMatrix.ColumnHeader>
						{/each}
					</OperationalMatrix.HeaderRow>
				</OperationalMatrix.Header>

				<OperationalMatrix.Body>
					{#if virtualWindow.topSpacerHeight > 0}
						<tr aria-hidden="true" data-matrix-spacer="top">
							<td
								colspan={totalColumns}
								class="h-(--spacer-height)"
								style:--spacer-height={`${virtualWindow.topSpacerHeight}px`}
							></td>
						</tr>
					{/if}
					{#each virtualWindow.visibleItems as item (item.key)}
						{#if item.gapBefore > 0}
							<tr aria-hidden="true" data-matrix-spacer="gap">
								<td colspan={totalColumns} class="h-(--spacer-height)" style:--spacer-height={`${item.gapBefore}px`}
								></td>
							</tr>
						{/if}
						{#if item.kind === 'group'}
							{@const gaps = groupGaps.get(item.group.id)}
							{@const band = bandByKey.get(item.group.id)}
							<OperationalMatrix.RowGroup
								group={item.group}
								columnSpan={1}
								virtualIndex={item.virtualIndex + HEADER_ROW_COUNT}
								class="h-8"
							>
								<div
									class="flex items-center gap-2 pl-(--band-indent)"
									data-band-level={band?.level ?? 0}
									style:--band-indent="{band?.level ?? 0}rem"
								>
									<button
										type="button"
										class="flex min-w-0 items-center gap-1.5 rounded-sm font-heading text-sm font-semibold tracking-wide uppercase focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
										aria-expanded={!item.group.collapsed}
										onclick={() => toggleBand(item.group.id)}
									>
										{#if item.group.collapsed}
											<ChevronRightIcon class="size-4 shrink-0" aria-hidden="true" />
										{:else}
											<ChevronDownIcon class="size-4 shrink-0" aria-hidden="true" />
										{/if}
										<span class="truncate">{item.group.label}</span>
										<span class="font-mono text-xs font-normal text-muted-foreground max-sm:hidden"
											>{display.matrixNeedsActionOnly
												? `${band?.shown ?? 0} of ${band?.members.length ?? 0}`
												: (band?.shown ?? 0)}</span
										>
									</button>
									{#if gaps && goalPercent !== null}
										<span
											class={[
												'ml-auto shrink-0 font-mono text-xs font-semibold tabular-nums',
												readinessBandTone[BRIEFING_BAND_TIER[gaps.readiness.band]]
											]}
										>
											{formatReadinessBandPercent(gaps.readiness.percent)}<span class="sr-only"> ready</span>
										</span>
									{/if}
								</div>
								{#snippet trailing()}
									{#each matrixColumns as column (column.id)}
										<td class="border border-border p-0 text-center">
											{#if item.group.collapsed}
												{@render gapCell(gaps?.byType[column.id])}
											{/if}
										</td>
									{/each}
								{/snippet}
							</OperationalMatrix.RowGroup>
						{:else}
							{@render matrixRow(item.row, item.virtualIndex)}
						{/if}
					{/each}
					{#if shownPersonnel.length === 0}
						<tr>
							<td colspan={totalColumns} class="px-3 py-6 text-left text-sm text-muted-foreground">
								No one needs action on these trainings.
							</td>
						</tr>
					{/if}
					{#if virtualWindow.bottomSpacerHeight > 0}
						<tr aria-hidden="true" data-matrix-spacer="bottom">
							<td
								colspan={totalColumns}
								class="h-(--spacer-height)"
								style:--spacer-height={`${virtualWindow.bottomSpacerHeight}px`}
							></td>
						</tr>
					{/if}
				</OperationalMatrix.Body>
			</OperationalMatrix.Table>
		</OperationalMatrix.Viewport>
	</OperationalMatrix.Root>

	{#if onRecord}
		<Popover.Root open={recordTarget !== null} onOpenChange={(open) => !open && closeRecord()}>
			<Popover.Content
				customAnchor={anchorElement}
				align="start"
				collisionPadding={8}
				class="w-88 max-w-[calc(100vw-1rem)]"
				onCloseAutoFocus={restoreCellFocus}
			>
				{#if recordSnapshot}
					{@const snapshot = recordSnapshot}
					{#key `${snapshot.person.id}:${snapshot.type.id}`}
						<TrainingCellPopover
							person={snapshot.person}
							type={snapshot.type}
							training={snapshot.training}
							statusInfo={snapshot.statusInfo}
							{orgId}
							today={asOf}
							isCurrent={() =>
								recordTarget?.personId === snapshot.person.id && recordTarget?.typeId === snapshot.type.id}
							onSave={onRecord}
							onOpenRecord={onPersonClick ? openPersonRecord : undefined}
							onExempt={onExempt && snapshot.type.canBeExempted && snapshot.statusInfo.status !== 'not-required'
								? (exempt) => onExempt(snapshot.type.id, snapshot.person.id, exempt)
								: undefined}
							onClose={closeRecord}
						/>
					{/key}
				{/if}
			</Popover.Content>
		</Popover.Root>
	{/if}
</div>
