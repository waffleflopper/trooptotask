<script lang="ts" generics="NextDays">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { personnelStore } from '$features/personnel/stores/personnel.svelte';
	import { groupManagementStore } from '$features/personnel/stores/groups.svelte';
	import { pinnedGroupsStore } from '../stores/pinnedGroups.svelte';
	import UsersIcon from '@lucide/svelte/icons/users';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import * as DataTable from '$lib/components/ui/data-table';
	import { getBrowserLocalStorage } from '$lib/web/browserStorage';
	import { LatestAddressWriter } from '$lib/utils/addressWriter';
	import { visibleUrl } from '$lib/utils/visibleUrl';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import { pageSections, useDataTable } from '$lib/components/ui/data-table';
	import type { ColumnDef, DataTableGroup, DataTableState } from '$lib/components/ui/data-table';
	import { HeaderToolbar } from '$lib/components/patterns/header-toolbar';
	import {
		WorkspaceToolbar,
		type ToolbarItem,
		type WorkspaceToolbarProps
	} from '$lib/components/patterns/workspace-toolbar';
	import { IsShortTouch } from '$lib/hooks/is-mobile.svelte';
	import type { PersonnelPageContext } from '$features/personnel/contexts/PersonnelPageContext.svelte';
	import type { Personnel } from '../personnel.types';
	import { personnelRecordHref } from '../personnelRecordHref';
	import { compareRankCodes, isCatalogRank } from '../rankCatalog';
	import {
		parseRosterFilter,
		ROSTER_FILTER_PARAM,
		ROSTER_SEARCH_PARAM,
		rosterFilterAnswerable,
		sameRosterFilter,
		serializeRosterFilter
	} from '../rosterFilter';
	import { rosterFilterOfChoice, rosterShowOptions } from '../rosterShowOptions';
	import { matchesRosterFilter, type RosterFilter } from '../rosterSignals';
	import { hasSubGroups, type Band } from '../groupTree';
	import { showSubGroups, showSubGroupsToggle } from '$lib/stores/showSubGroups.svelte';
	import { MediaQuery, SvelteSet } from 'svelte/reactivity';
	import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
	import type { ComposerKind } from '../rosterComposer';
	import PersonnelBulkBar from './roster/PersonnelBulkBar.svelte';
	import PersonnelFilterChips from './roster/PersonnelFilterChips.svelte';
	import PersonnelGroupHeader from './roster/PersonnelGroupHeader.svelte';
	import PersonnelRosterHeader from './roster/PersonnelRosterHeader.svelte';
	import PersonnelRosterRow from './roster/PersonnelRosterRow.svelte';
	import RosterBulkComposer from './roster/RosterBulkComposer.svelte';
	import RosterNotePopover from './roster/RosterNotePopover.svelte';
	import RosterPeekPanel from './roster/RosterPeekPanel.svelte';
	import { personnelToolbarItems } from './roster/personnelToolbarItems';
	import { RosterQuickEdit } from './roster/quickEdit.svelte';
	import type { RosterRowControls } from './roster/rosterRow';
	import { RosterSelection } from './roster/rosterSelection.svelte';

	interface Props {
		ctx: PersonnelPageContext;
		nextDays?: Snippet<[calendar: NextDays | null]>;
	}

	let { ctx, nextDays }: Props = $props();
	const orgUrlSegment = $derived(ctx.orgUrlSegment ?? ctx.orgId);

	const ROSTER_PAGE_SIZES = [50, 75, 100, 200] as const;
	const ROSTER_PAGE_SIZE = 100;
	const PAGE_SIZE_KEY = 't2t:personnel-roster-page-size';
	const peekFits = new MediaQuery('min-width: 1280px', false);
	const shortTouch = new IsShortTouch();
	const groupOf = (person: Personnel): string | null => person.groupId;
	const canViewRoster = $derived(ctx.canViewRoster);
	const canAddPersonnel = $derived(ctx.canAddPersonnel);
	const tree = $derived(ctx.groupTree);
	const soleLeaf = $derived(ctx.soleLeafGroup);
	const banded = $derived(soleLeaf === null);
	const nestedTree = $derived(hasSubGroups(tree));
	const nested = $derived(nestedTree && showSubGroups.current);
	const groupKey = (person: Personnel): string =>
		(nested ? person.groupId : (tree.rootOf(person.groupId)?.id ?? person.groupId)) ?? '';
	const viewMode = $derived(banded ? ctx.viewMode : 'alphabetical');
	let locallyArchivedIds = new SvelteSet<string>();
	const visibleAllActivePersonnel = $derived(
		ctx.allActivePersonnel.filter((person) => !locallyArchivedIds.has(person.id))
	);
	const signalSummary = $derived(ctx.summarizeSignals(visibleAllActivePersonnel));

	const addressBar = $derived(visibleUrl());
	const requestedFilter = $derived(parseRosterFilter(addressBar.searchParams.get(ROSTER_FILTER_PARAM)));
	const rosterFilter = $derived<RosterFilter | null>(
		requestedFilter &&
			ctx.signals.status === 'ready' &&
			rosterFilterAnswerable(requestedFilter, {
				access: ctx.signals.access,
				lossesEnabled: ctx.lossesEnabled,
				statusTypes: ctx.signals.statusTypes
			})
			? requestedFilter
			: null
	);
	const filterUnavailable = $derived(
		requestedFilter !== null && (ctx.signals.status === 'failed' || (ctx.signals.status === 'ready' && !rosterFilter))
	);
	/** The Show menu names the filter the address asks for while its counts load, before the roster can apply it. */
	const showMenuFilter = $derived(filterUnavailable ? null : requestedFilter);
	function shownByFilter(person: Personnel): boolean {
		if (!rosterFilter) return true;
		const row = ctx.signalRow(person);
		return row.kind !== 'ready' || matchesRosterFilter(row.value, rosterFilter);
	}
	const visibleAlphabeticalPersonnel = $derived(
		ctx.alphabeticalPersonnel.filter((person) => !locallyArchivedIds.has(person.id) && shownByFilter(person))
	);
	const visibleFilteredPersonnel = $derived(
		ctx.filteredPersonnel.filter((person) => !locallyArchivedIds.has(person.id) && shownByFilter(person))
	);

	function showFilter(next: RosterFilter | null): void {
		const url = new URL(addressBar.href);
		if (next) url.searchParams.set(ROSTER_FILTER_PARAM, serializeRosterFilter(next));
		else url.searchParams.delete(ROSTER_FILTER_PARAM);
		showFirstPages();
		const target = `${url.pathname}${url.search}` as `/org/${string}/personnel`;
		void goto(resolve(target as '/'), { replace: true, reset: false });
	}

	function toggleFilter(next: RosterFilter): void {
		showFilter(sameRosterFilter(requestedFilter, next) ? null : next);
	}

	$effect(() => {
		const raw = addressBar.searchParams.get(ROSTER_FILTER_PARAM);
		if (raw !== null && parseRosterFilter(raw) === null) showFilter(null);
	});
	const canSelect = $derived(
		visibleAllActivePersonnel.some(
			(p) => ctx.canManagePersonnelRecord(p) || ctx.canExportPersonnelRecord(p) || ctx.canArchivePersonnelRecord(p)
		)
	);
	const selection = new RosterSelection();
	let active = true;
	onDestroy(() => {
		active = false;
	});
	const selectedPeople = $derived(visibleAllActivePersonnel.filter((person) => selection.has(person.id)));
	const hiddenSelected = $derived.by(() => {
		const searched = new Set(ctx.filteredPersonnel.map((person) => person.id));
		let count = 0;
		let bySearch = false;
		let byFilter = false;
		for (const person of selectedPeople) {
			const hiddenBySearch = !searched.has(person.id);
			const hiddenByFilter = !shownByFilter(person);
			if (!hiddenBySearch && !hiddenByFilter) continue;
			count++;
			bySearch ||= hiddenBySearch;
			byFilter ||= hiddenByFilter;
		}
		return { count, by: bySearch && byFilter ? 'search and filter' : byFilter ? 'filter' : 'search' } as const;
	});

	$effect(() => {
		const ids = visibleAllActivePersonnel.map((person) => person.id);
		if (ctx.signals.status === 'ready') ctx.signals.ensure(ids);
	});

	const personnelColumns = $derived.by<ColumnDef<Personnel>[]>(() => {
		const rankCatalog = ctx.data.rankCatalog?.length ? ctx.data.rankCatalog : undefined;
		const columns: ColumnDef<Personnel>[] = [
			{
				key: 'status',
				header: '',
				headerAriaLabel: 'Status today',
				value: () => '',
				searchable: false,
				sortable: false,
				width: '28px'
			},
			{
				key: 'rank',
				header: 'Rank',
				value: (p) => p.rank,
				compare: (a, b) => compareRankCodes(a.rank, b.rank, { catalog: rankCatalog }),
				sortsLast: (p) => !isCatalogRank(p.rank, rankCatalog),
				width: '64px',
				hiddenBelow: '@3xl'
			},
			{
				key: 'name',
				header: 'Name',
				value: (p) => `${p.lastName}, ${p.firstName}`,
				compare: (a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)
			},
			{ key: 'mos', header: 'MOS', value: (p) => p.mos, width: '72px', hiddenBelow: '@3xl' },
			{
				key: 'role',
				header: 'Duty Role',
				value: (p) => p.clinicRole,
				hiddenBelow: ['md', '@3xl'],
				hidden: peekOpen
			},
			{ key: 'group', header: 'Group', value: (p) => p.groupName, hiddenBelow: ['md', '@3xl'], hidden: peekOpen },
			{
				key: 'attention',
				header: 'Needs attention',
				value: () => '',
				searchable: false,
				sortable: false,
				width: 'min(22rem, 35cqw)',
				hiddenBelow: '@xl'
			},
			{
				key: 'actions',
				header: '',
				headerAriaLabel: 'Actions',
				value: () => '',
				searchable: false,
				sortable: false,
				width: peekOpen ? '40px' : '112px',
				hiddenBelow: 'md'
			}
		];
		if (canSelect) {
			columns.unshift({
				key: 'select',
				header: '',
				headerAriaLabel: 'Select',
				value: () => '',
				searchable: false,
				sortable: false,
				width: '36px'
			});
		}
		return columns;
	});

	const groupedColumns = $derived(personnelColumns.filter((column) => column.key !== 'group'));

	const azTable = useDataTable<Personnel>({
		data: () => holdOrder(visibleAlphabeticalPersonnel, 'az'),
		columns: () => personnelColumns,
		initialSortKey: 'name',
		initialSortDirection: 'asc',
		pageSize: ROSTER_PAGE_SIZE
	});

	const groupedTable = useDataTable<Personnel>({
		data: () => holdOrder(visibleFilteredPersonnel, 'grouped'),
		columns: () => groupedColumns,
		initialSortKey: 'name',
		initialSortDirection: 'asc',
		groupBy: { key: groupKey }
	});

	interface RosterSection extends DataTableGroup<Personnel> {
		level: number;
		name: string;
		people: Personnel[];
		topLevel: boolean;
		parentKey: string | null;
	}

	const sections = $derived.by((): RosterSection[] => {
		const sorted = new Map(groupedTable.groups.map((group) => [group.key, group.rows]));
		const out: RosterSection[] = [];
		const take = (key: string): Personnel[] => sorted.get(key) ?? [];
		const subtree = (band: Band<Personnel>): Personnel[] => [...band.hq, ...band.children.flatMap(subtree)];
		const visit = (band: Band<Personnel>) => {
			const { node } = band;
			const collapsed = ctx.collapsedGroups.has(node.id);
			out.push({
				key: node.id,
				label: tree.label(node.id),
				name: node.level === 0 ? tree.label(node.id) : node.name,
				level: node.level,
				topLevel: node.parentId === null,
				parentKey: node.parentId,
				rows: take(node.id),
				people: subtree(band),
				collapsed
			});
			if (!collapsed) band.children.forEach(visit);
		};
		tree.bands(visibleFilteredPersonnel, groupOf, { nested }).forEach(visit);
		const loose = groupedTable.groups
			.filter((group) => !tree.node(group.key))
			.toSorted(
				(a, b) => Number(a.key === '') - Number(b.key === '') || a.rows[0].groupName.localeCompare(b.rows[0].groupName)
			);
		for (const group of loose) {
			const collapsed = ctx.collapsedGroups.has(group.key);
			const label = group.key ? group.rows[0].groupName : 'Unassigned';
			out.push({
				key: group.key,
				label,
				name: label,
				level: 0,
				topLevel: true,
				parentKey: null,
				rows: take(group.key),
				people: group.rows,
				collapsed
			});
		}
		return out;
	});
	const sectionByKey = $derived(new Map(sections.map((section) => [section.key, section])));
	let bandedPage = $state(1);
	let pageTurns = 0;
	let bandedPageSize = $state<number>(ROSTER_PAGE_SIZE);
	const bandedPages = $derived(pageSections<Personnel, RosterSection>(sections, bandedPageSize, bandedPage));
	$effect(() => {
		if (bandedPage !== bandedPages.page) bandedPage = bandedPages.page;
	});
	const bandedTable: DataTableState<Personnel> = Object.create(groupedTable, {
		groups: { get: () => bandedPages.sections },
		allRows: { get: () => bandedPages.rows },
		page: { get: () => bandedPages.page },
		totalPages: { get: () => bandedPages.totalPages },
		pageSize: { get: () => bandedPageSize },
		setPage: {
			value: (page: number) => {
				pageTurns++;
				bandedPage = Math.min(Math.max(1, page), bandedPages.totalPages);
			}
		},
		setPageSize: { value: setPageSize },
		toggleSort: {
			value: (key: string) => {
				groupedTable.toggleSort(key);
				pageTurns++;
				bandedPage = 1;
			}
		},
		toggleGroup: {
			value: (key: string) => {
				ctx.toggleGroup(key);
				void followGroup(key, `[data-roster-group="${CSS.escape(key)}"] [aria-expanded]`);
			}
		},
		expandAll: { value: () => ctx.collapsedGroups.clear() },
		collapseAll: { value: () => sections.forEach((section) => ctx.collapsedGroups.add(section.key)) }
	});

	let heldOrders = $state.raw<Record<'az' | 'grouped', Map<string, number>> | null>(null);

	function holdOrder(rows: Personnel[], table: 'az' | 'grouped'): Personnel[] {
		const order = heldOrders?.[table];
		if (!order) return rows;
		const place = (person: Personnel) => order.get(person.id) ?? Number.MAX_SAFE_INTEGER;
		return [...rows].sort((a, b) => place(a) - place(b));
	}

	function holdCurrentOrder() {
		const places = (rows: Personnel[]) => new Map(rows.map((person, index) => [person.id, index]));
		heldOrders = {
			az: places(holdOrder(visibleAlphabeticalPersonnel, 'az')),
			grouped: places(holdOrder(visibleFilteredPersonnel, 'grouped'))
		};
	}

	$effect(() => {
		void [
			azTable.sortKey,
			azTable.sortDirection,
			azTable.search,
			groupedTable.sortKey,
			groupedTable.sortDirection,
			groupedTable.search,
			viewMode
		];
		heldOrders = null;
	});

	const urlSearch = $derived(addressBar.searchParams.get(ROSTER_SEARCH_PARAM) ?? '');
	let rosterSearch = $state(untrack(() => urlSearch));
	untrack(() => (ctx.searchQuery = urlSearch));
	const searchAddress = new LatestAddressWriter();
	let focusedRowId = $state<string | null>(null);
	let notePerson = $state<Personnel | null>(null);
	let noteComposer = $state<RosterNotePopover>();
	let bulkCompose = $state<{
		kind: ComposerKind;
		personnelIds: string[];
		skipped: number;
		heading: string;
		anchor: string;
	} | null>(null);
	let bulkComposer = $state<RosterBulkComposer>();
	let peekedId = $state<string | null>(null);
	let peekBrowsing = $state(false);
	let peekPanel = $state<RosterPeekPanel<NextDays>>();
	const peekedPerson = $derived(
		peekedId && !locallyArchivedIds.has(peekedId) ? (ctx.getPersonnelById(peekedId) ?? null) : null
	);
	const peekOpen = $derived(peekFits.current && canViewRoster && peekedPerson !== null);
	const activeTable = $derived(viewMode === 'alphabetical' ? azTable : bandedTable);
	const shownRows = $derived(
		activeTable.groups.length > 0
			? activeTable.groups.flatMap((group) => (group.collapsed ? [] : group.rows))
			: activeTable.rows
	);
	const shownIds = $derived(shownRows.map((person) => person.id));
	// Everyone the search and filter match, on every page and in collapsed Groups: what "Select all" picks.
	const matchingIds = $derived(
		(viewMode === 'alphabetical' ? visibleAlphabeticalPersonnel : visibleFilteredPersonnel).map((person) => person.id)
	);
	const selectAllMatching = $derived(
		matchingIds.some((id) => !selection.has(id)) ? { count: matchingIds.length } : null
	);
	const headerSelectsPage = $derived(matchingIds.length > shownIds.length);
	const peekSequence = $derived(activeTable.allRows);
	const peekPosition = $derived({
		index: peekSequence.findIndex((person) => person.id === peekedId),
		total: peekSequence.length
	});
	const quickEdit = new RosterQuickEdit({
		person: (id) => ctx.getPersonnelById(id),
		groups: () => groupManagementStore.items,
		save: (id, data) => {
			holdCurrentOrder();
			return personnelStore.updateOrThrow(id, data);
		},
		refreshSignals: (ids) => void ctx.signals.refresh(ids),
		peekChanged: (id, before, after) => ctx.peek.changed(id, before, after),
		dataSheetHref: (person) => personnelRecordHref(orgUrlSegment, person, 'data-sheet'),
		navigate: (href) => void goto(href),
		closed: (id) => void restoreRowFocus(id)
	});
	$effect(() => quickEdit.closeIfGone());
	$effect(() => () => quickEdit.dispose());
	const rowControls: RosterRowControls = {
		get selectable() {
			return canSelect;
		},
		isSelected: (id) => selection.has(id),
		select: (id, selected, range) => selection.set(id, selected, range ? shownIds : undefined),
		get filter() {
			return rosterFilter;
		},
		get tabRowId() {
			return shownRows.some((person) => person.id === focusedRowId) ? focusedRowId : (shownRows[0]?.id ?? null);
		},
		focused: (id) => (focusedRowId = id),
		recordHref,
		openRecord: (person) => void goto(recordHref(person)),
		get noteOpenFor() {
			return notePerson?.id ?? null;
		},
		note: openNote,
		edit: quickEdit,
		get peekedId() {
			return peekOpen ? peekedId : null;
		},
		get peekFits() {
			return peekFits.current;
		},
		peek(person) {
			if (!peekFits.current || !ctx.canOpenPersonnelDetail(person)) return false;
			showPeek(person, false);
			return true;
		},
		closePeek,
		peekKey(event) {
			if (!peekOpen) return false;
			const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
			if (key === 'j' || key === 'k') stepPeek(key === 'j' ? 1 : -1, true);
			else if (key === 'Escape') closePeek();
			else if (key === 'Tab' && !event.shiftKey) peekPanel?.focusFirst();
			else return false;
			return true;
		}
	};
	const canNoteAny = $derived(shownRows.some((p) => ctx.canManagePersonnelRecord(p)));
	const canQuickEditAny = $derived(shownRows.some((p) => ctx.canManagePersonnelRecord(p)));

	function replaceComposer(open: () => void): void {
		ctx.signals.noticeDay();
		const composer = notePerson ? noteComposer : bulkCompose ? bulkComposer : undefined;
		if (composer) composer.requestClose(open);
		else if (peekPanel) peekPanel.release(open);
		else open();
	}

	function openNote(person: Personnel): void {
		if (notePerson?.id === person.id) noteComposer?.requestClose();
		else replaceComposer(() => (notePerson = person));
	}

	const peopleCount = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

	function openBulkCompose(people: readonly Personnel[], kind: ComposerKind, heading: string, anchor: string): void {
		const writable = people.filter((person) => ctx.canManagePersonnelRecord(person));
		replaceComposer(
			() =>
				(bulkCompose = {
					kind,
					personnelIds: writable.map((person) => person.id),
					skipped: people.length - writable.length,
					heading: heading.replace('{count}', peopleCount(writable.length)),
					anchor
				})
		);
	}

	function composeForSelection(kind: ComposerKind): void {
		openBulkCompose(selectedPeople, kind, '{count}', '[data-roster-bulk-bar]');
	}

	function noteToGroup(key: string, label: string): void {
		const members = visibleAllActivePersonnel.filter((person) => tree.contains(key, person.groupId));
		openBulkCompose(members, 'note', `${label} · {count}`, `[data-roster-group="${CSS.escape(key)}"]`);
	}

	function handleRosterKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented || selection.size === 0 || bulkCompose) return;
		selection.clear();
	}

	function handleArchived(result: { archivedIds: string[]; approvalRequestedIds: string[] }): void {
		for (const id of result.archivedIds) {
			locallyArchivedIds.add(id);
			personnelStore.removeLocal(id);
		}
		selection.remove([...result.archivedIds, ...result.approvalRequestedIds]);
	}

	function handleRestored(ids: string[]): void {
		for (const id of ids) locallyArchivedIds.delete(id);
	}

	async function closeNote(): Promise<void> {
		const id = notePerson?.id;
		notePerson = null;
		await tick();
		if (!id || (document.activeElement && document.activeElement !== document.body)) return;
		document.querySelector<HTMLElement>(`[data-roster-row="${CSS.escape(id)}"]`)?.focus();
	}

	const orgId = $derived(ctx.orgId);
	$effect(() => {
		void orgId;
		notePerson = null;
		bulkCompose = null;
		selection.clear();
		peekedId = null;
	});

	$effect(() => {
		const peek = ctx.peek;
		const id = peekOpen ? peekedId : null;
		const browsing = peekBrowsing;
		untrack(() => (id ? peek.show(id, { browsing }) : peek.close()));
	});

	$effect(() => {
		const peek = ctx.peek;
		return () => peek.close();
	});

	$effect(() => {
		if (!peekOpen || !peekedPerson || shownByFilter(peekedPerson)) return;
		untrack(() => {
			const close = () => {
				peekedId = null;
				const next = rowControls.tabRowId;
				if (next) void restoreRowFocus(next);
			};
			if (peekPanel) peekPanel.release(close);
			else close();
		});
	});

	async function focusRow(id: string): Promise<void> {
		await tick();
		document.querySelector<HTMLElement>(`[data-roster-row="${CSS.escape(id)}"]`)?.focus();
	}

	async function focusAfterClose(id: string): Promise<void> {
		await tick();
		const row = document.querySelector<HTMLElement>(`[data-roster-row="${CSS.escape(id)}"]`);
		(
			row ??
			document.querySelector<HTMLElement>('[data-roster-row]') ??
			document.querySelector<HTMLElement>('[data-slot="workspace-toolbar"] input[type="search"]')
		)?.focus();
	}

	function showPeek(person: Personnel, browsing: boolean, then?: () => void): void {
		const show = () => {
			peekedId = person.id;
			peekBrowsing = browsing;
			then?.();
		};
		if (peekPanel && peekedId !== person.id) peekPanel.release(show);
		else show();
	}

	function stepPeek(step: 1 | -1, moveFocus: boolean): void {
		const sequence = peekSequence;
		const from = sequence.findIndex((person) => person.id === peekedId);
		for (let index = from + step; index >= 0 && index < sequence.length; index += step) {
			const next = sequence[index];
			if (!ctx.canOpenPersonnelDetail(next)) continue;
			showPeek(next, true, () => {
				activeTable.setPage(Math.floor(index / activeTable.pageSize) + 1);
				if (moveFocus) void focusRow(next.id);
			});
			return;
		}
	}

	function closePeek(): void {
		const id = peekedId;
		if (!id) return;
		const close = () => {
			peekedId = null;
			void focusAfterClose(id);
		};
		if (peekPanel) peekPanel.release(close);
		else close();
	}

	function recordHref(person: Personnel): string {
		return personnelRecordHref(orgUrlSegment, person);
	}

	async function restoreRowFocus(personnelId: string) {
		await tick();
		if (document.activeElement && document.activeElement !== document.body) return;
		document.querySelector<HTMLElement>(`[data-roster-row="${CSS.escape(personnelId)}"]`)?.focus();
	}

	async function followGroup(groupKey: string, control: string) {
		if (!bandedPages.sections.some((section) => section.key === groupKey))
			bandedPage = bandedPages.opensOn.get(groupKey) ?? bandedPage;
		await tick();
		if (!active || (document.activeElement && document.activeElement !== document.body)) return;
		document.querySelector<HTMLElement>(control)?.focus();
	}

	async function togglePin(groupKey: string) {
		const pin = `[data-pin-group="${CSS.escape(groupKey)}"]`;
		const pinOrgId = orgId;
		const saved = pinnedGroupsStore.toggle(groupKey);
		await followGroup(groupKey, pin);
		const turns = pageTurns;
		await saved;
		if (active && orgId === pinOrgId && pageTurns === turns) await followGroup(groupKey, pin);
	}

	function setRosterSearch(value: string): void {
		showSearch(value);
		void searchAddress
			.write({
				url: (url) =>
					value ? url.searchParams.set(ROSTER_SEARCH_PARAM, value) : url.searchParams.delete(ROSTER_SEARCH_PARAM)
			})
			.catch(() => {});
	}

	function showSearch(value: string): void {
		rosterSearch = value;
		ctx.searchQuery = value;
		showFirstPages();
	}

	$effect(() => {
		const fromAddress = urlSearch;
		untrack(() => {
			if (!searchAddress.writing && fromAddress !== rosterSearch) showSearch(fromAddress);
		});
	});

	function showFirstPages(): void {
		azTable.setPage(1);
		pageTurns++;
		bandedPage = 1;
	}

	function setPageSize(size: number): void {
		azTable.setPageSize(size);
		bandedPageSize = size;
		pageTurns++;
		bandedPage = 1;
		rememberPageSize(size);
	}

	function rememberPageSize(size: number): boolean {
		try {
			getBrowserLocalStorage()?.setItem(PAGE_SIZE_KEY, String(size));
			return true;
		} catch {
			return false;
		}
	}

	onMount(() => {
		const stored = Number(getBrowserLocalStorage()?.getItem(PAGE_SIZE_KEY));
		if (stored !== ROSTER_PAGE_SIZE && ROSTER_PAGE_SIZES.some((size) => size === stored)) setPageSize(stored);
	});

	// What the toolbar needs beside the header's search and bell: its search icon, More and Add, with the rest folded in.
	const PERSONNEL_TOOLBAR_REM = 16;
	/** The selection bar on its side: Clear, the count, five 44px actions; and with "All N" beside the count. */
	const SELECTION_BAR_REM = 26;
	const SELECTION_BAR_SELECT_ALL_REM = 32;

	// The page's toolbar is hidden while the selection bar takes its place in the header, and a hidden element drops focus
	// to the page, where Escape no longer reaches the roster. Focus that was in the toolbar moves to the bar, and back.
	let toolbarFocus: HTMLElement | null = null;
	const RESTORE_FOCUS_FRAMES = 20;
	function restoreToolbarFocus(target: HTMLElement, framesLeft = RESTORE_FOCUS_FRAMES) {
		const active = document.activeElement;
		if (!target.isConnected || (active && active !== document.body && active !== target)) return;
		target.focus();
		if (document.activeElement !== target && framesLeft > 0) {
			requestAnimationFrame(() => restoreToolbarFocus(target, framesLeft - 1));
		}
	}
	const hasSelection = $derived(selectedPeople.length > 0);
	$effect(() => {
		const selected = hasSelection;
		void tick().then(() => {
			const active = document.activeElement;
			if (!selected) {
				if (toolbarFocus) restoreToolbarFocus(toolbarFocus);
				toolbarFocus = null;
			} else if (
				shortTouch.current &&
				active instanceof HTMLElement &&
				active.closest('main [data-header-toolbar]:not([data-selection-bar])') &&
				document.querySelector('[data-selection-bar][data-header-toolbar="header"]')
			) {
				toolbarFocus = active;
				document.querySelector<HTMLElement>('[data-roster-bulk-bar] [aria-label="Clear selection"]')?.focus();
			}
		});
	});

	const importHref = $derived(ctx.canImportPersonnel ? `/org/${orgUrlSegment}/personnel/import` : null);

	const EMPTY_ROSTER_DESCRIPTIONS = {
		'add-and-import': 'Add one person, or import a roster spreadsheet.',
		add: 'Add the first person to start the roster.',
		import: 'Import a roster spreadsheet to fill it.',
		none: 'People appear here once someone who manages Personnel adds them.'
	} as const;
	const emptyRosterDescription = $derived(
		EMPTY_ROSTER_DESCRIPTIONS[
			canAddPersonnel ? (importHref ? 'add-and-import' : 'add') : importHref ? 'import' : 'none'
		]
	);

	const toolbarItems = $derived(
		personnelToolbarItems({
			viewMode: banded ? ctx.viewMode : null,
			onViewModeChange: (mode) => (ctx.viewMode = mode),
			showSubGroups: banded && nestedTree ? showSubGroupsToggle() : null,
			onManageGroups: ctx.canManageGroups ? () => ctx.openGroupEditor(tree.roots[0]?.id ?? null) : null,
			importHref
		})
	);

	const toolbarSearch = $derived({
		label: 'Search by name, rank, MOS, role, or group',
		placeholder: 'Search name, rank, MOS, role, or group...',
		value: rosterSearch,
		onValueChange: setRosterSearch
	} satisfies NonNullable<WorkspaceToolbarProps['search']>);

	// A phone on its side has no room for the headcount strip and the chip row, so their choices and counts are one Show
	// menu in the toolbar. The strip and the chips stay in the page, hidden, so turning the phone loses nothing.
	const showOptions = $derived(
		shortTouch.current
			? rosterShowOptions({
					activeCount: visibleAllActivePersonnel.length,
					summary: signalSummary,
					filter: showMenuFilter,
					statusTypes: ctx.signals.statusTypes,
					canViewAvailability: ctx.canViewAvailability,
					expectedChipCount: ctx.expectedChipCount
				})
			: null
	);
	const landscapeToolbarItems = $derived.by<ToolbarItem[]>(() => [
		...toolbarItems,
		...(showOptions
			? [
					{
						kind: 'select',
						id: 'show-only',
						label: 'Show',
						ariaLabel: 'Show only',
						options: showOptions,
						value: showMenuFilter ? serializeRosterFilter(showMenuFilter) : '',
						defaultValue: '',
						onValueChange: (value) => showFilter(rosterFilterOfChoice(value))
					} satisfies ToolbarItem
				]
			: [])
	]);

	const toolbarPrimary = $derived.by<WorkspaceToolbarProps['primary']>(() =>
		canAddPersonnel
			? {
					kind: 'action',
					id: 'add-person',
					label: shortTouch.current ? 'Add' : 'Add Person',
					ariaLabel: shortTouch.current ? 'Add Person' : undefined,
					onclick: () => ctx.handleAdd()
				}
			: undefined
	);
</script>

<svelte:head>
	<title>Personnel - Troop to Task</title>
</svelte:head>

<div class="flex h-full min-h-0 overflow-hidden bg-background max-md:h-auto max-md:overflow-visible">
	{#if !canViewRoster}
		<div
			class="m-6 flex min-h-80 flex-1 flex-col items-center justify-center rounded-lg border bg-card p-8 text-center text-muted-foreground"
		>
			<h2 class="mb-2 text-xl font-semibold tracking-tight text-foreground">Access Restricted</h2>
			<p class="m-0 max-w-prose leading-relaxed">
				You don't have permission to view this area. Contact your unit admin for access.
			</p>
		</div>
	{:else}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="@container/roster flex max-h-full min-h-0 min-w-0 flex-1 flex-col gap-4 self-start overflow-clip px-6 pt-4 pb-5 max-md:max-h-none max-md:self-stretch max-sm:p-3 short-touch:@container-normal short-touch:gap-1 short-touch:px-3 short-touch:pt-1"
			onkeydown={handleRosterKeydown}
		>
			<PersonnelRosterHeader
				unitName={ctx.orgName}
				scopeLabel={soleLeaf?.name ?? null}
				activeCount={visibleAllActivePersonnel.length}
				summary={signalSummary}
				canViewAvailability={ctx.canViewAvailability && !peekOpen}
				filter={rosterFilter}
				statusTypes={ctx.signals.statusTypes}
				onToggleFilter={toggleFilter}
			/>

			<HeaderToolbar needsRem={PERSONNEL_TOOLBAR_REM}>
				<WorkspaceToolbar
					ariaLabel="Personnel controls"
					items={shortTouch.current ? landscapeToolbarItems : toolbarItems}
					search={toolbarSearch}
					primary={toolbarPrimary}
				/>
			</HeaderToolbar>

			<PersonnelFilterChips
				summary={signalSummary}
				expectedCount={ctx.expectedChipCount}
				filter={rosterFilter}
				onToggle={(chip) => toggleFilter({ kind: 'chip', chip })}
			/>

			{#if ctx.signals.status === 'failed'}
				<Alert.Root role="status">
					<Alert.Description>
						Today's status and Needs attention could not be loaded.
						{#if filterUnavailable}<span class="block">Filter unavailable.</span>{/if}
					</Alert.Description>
					<Alert.Action>
						<Button type="button" variant="outline" size="sm" onclick={() => ctx.signals.reload()}>Reload</Button>
					</Alert.Action>
				</Alert.Root>
			{/if}

			{#if filterUnavailable && ctx.signals.status === 'ready'}
				<Alert.Root role="status">
					<Alert.Description>Filter unavailable.</Alert.Description>
					<Alert.Action>
						<Button type="button" variant="outline" size="sm" onclick={() => showFilter(null)}>Clear filter</Button>
					</Alert.Action>
				</Alert.Root>
			{/if}

			{#if ctx.lossWarningsUnavailable}
				<Alert.Root role="status">
					<Alert.Description>Loss warnings could not be loaded, so ETS and PCS flags are not shown.</Alert.Description>
					<Alert.Action>
						<Button type="button" variant="outline" size="sm" onclick={() => window.location.reload()}
							>Reload page</Button
						>
					</Alert.Action>
				</Alert.Root>
			{/if}

			{#if visibleAllActivePersonnel.length === 0}
				<Empty.Root>
					<Empty.Header>
						<Empty.Media variant="icon">
							<UsersIcon aria-hidden="true" />
						</Empty.Media>
						<Empty.Title>No personnel on the active roster</Empty.Title>
						<Empty.Description>{emptyRosterDescription}</Empty.Description>
					</Empty.Header>
					{#if canAddPersonnel || importHref}
						<Empty.Content class="flex-row flex-wrap justify-center">
							{#if canAddPersonnel}
								<Button onclick={() => ctx.handleAdd()}>Add Person</Button>
							{/if}
							{#if importHref}
								<Button variant="outline" href={importHref}>Import</Button>
							{/if}
						</Empty.Content>
					{/if}
				</Empty.Root>
			{:else}
				<div
					class="flex min-h-0 min-w-0 flex-1 [&_[data-slot='data-table']]:min-h-0 [&_[data-slot='data-table']]:w-full [&_[data-slot='data-table']]:flex-1"
				>
					<DataTable.DataTable
						pageSticky
						table={activeTable}
						columns={viewMode === 'by-group' ? groupedColumns : personnelColumns}
						ariaLabel="Personnel roster"
						stickyGroup={nested ? (key) => sectionByKey.get(key)?.level === 0 : undefined}
						emptyMessage={rosterFilter
							? 'No personnel match this filter.'
							: rosterSearch.trim()
								? 'No personnel match your search.'
								: 'No personnel in this Group.'}
						emptyLevel={2}
						maxHeight="100%"
						pageSizeOptions={ROSTER_PAGE_SIZES}
						onPageSizeChange={setPageSize}
					>
						{#snippet headerCell(column)}
							{#if column.key === 'select'}
								{@const state = selection.state(shownIds)}
								<span class="inline-flex min-h-8 items-center">
									<DataTable.SelectionCheckbox
										checked={state === 'all'}
										indeterminate={state === 'some'}
										disabled={shownIds.length === 0}
										ariaLabel={headerSelectsPage ? 'Select everyone on this page' : 'Select everyone shown'}
										onCheckedChange={(selected) => selection.setAll(shownIds, selected)}
									/>
								</span>
							{:else if column.sortable !== false}
								<DataTable.SortableHeader table={activeTable} {column} />
							{:else}
								<span aria-label={column.headerAriaLabel} class="inline-flex h-8 items-center">{column.header}</span>
							{/if}
						{/snippet}
						{#snippet row(person, columns)}
							<PersonnelRosterRow {person} {columns} {ctx} controls={rowControls} />
						{/snippet}
						{#snippet groupHeader(group)}
							{@const section = sectionByKey.get(group.key)}
							{@const people = section?.people ?? []}
							{@const ids = people.map((person) => person.id)}
							{@const unassigned = group.key === ''}
							{@const groupId = unassigned ? null : group.key}
							<PersonnelGroupHeader
								{group}
								level={section?.level ?? 0}
								name={section?.name}
								{people}
								{ctx}
								pinned={pinnedGroupsStore.list.includes(group.key)}
								{unassigned}
								onTogglePin={ctx.canPinGroups && (unassigned || section?.topLevel) ? togglePin : null}
								selection={canSelect
									? { state: selection.state(ids), set: (selected) => selection.setAll(ids, selected) }
									: null}
								onNoteToEveryone={!unassigned && groupId && ctx.canManagePersonnelInGroup(groupId)
									? () => noteToGroup(group.key, group.label)
									: null}
							/>
						{/snippet}
					</DataTable.DataTable>
				</div>
				<div class="flex min-h-6 items-center justify-between gap-4 font-mono text-xs text-muted-foreground">
					<span aria-live="polite">
						{activeTable.totalRows} of {visibleAllActivePersonnel.length}
						{rosterFilter ? 'match' : 'shown'}
					</span>
					<span class="flex gap-4 whitespace-nowrap max-md:hidden @max-xl/roster:hidden" aria-hidden="true">
						{#if ctx.canReadPersonnelDetails && peekFits.current}<span>Space preview</span>{/if}
						{#if canSelect}<span>X select</span>{/if}
						{#if canNoteAny}<span>N note</span>{/if}
						{#if canQuickEditAny}<span>E quick edit</span>{/if}
						{#if ctx.canReadPersonnelDetails}<span>↵ open record</span>{/if}
					</span>
				</div>
			{/if}
			{#if selectedPeople.length > 0}
				<!-- overflow-clip, not hidden: hidden makes a scroll container and breaks sticky. -->
				<div
					class="pointer-events-none sticky bottom-4 z-20 flex justify-center max-md:bottom-[calc(--spacing(4)+var(--safe-bottom)+var(--tab-bar-height))] max-sm:max-md:bottom-[calc(--spacing(3)+var(--safe-bottom)+var(--tab-bar-height))]"
				>
					<div class="pointer-events-auto max-w-full">
						<!-- On its side the bar takes the header's place from the toolbar, which stays in the page, hidden, for as long as
						     people are selected. Without room for it in the header it is at the bottom, on one line where that fits. -->
						<HeaderToolbar
							needsRem={selectAllMatching ? SELECTION_BAR_SELECT_ALL_REM : SELECTION_BAR_REM}
							data-selection-bar
						>
							<PersonnelBulkBar
								{ctx}
								people={selectedPeople}
								hidden={hiddenSelected}
								selectAll={selectAllMatching}
								onselectall={() => selection.only(matchingIds)}
								oncompose={composeForSelection}
								onclear={() => selection.clear()}
								onarchived={handleArchived}
								onrestored={handleRestored}
								isCurrent={(startedFor) => active && orgId === startedFor}
							/>
						</HeaderToolbar>
					</div>
				</div>
			{/if}
		</div>
		{#if peekOpen && peekedPerson}
			<RosterPeekPanel
				bind:this={peekPanel}
				{ctx}
				person={peekedPerson}
				position={peekPosition}
				onstep={(step) => stepPeek(step, false)}
				onclose={closePeek}
				onquickedit={(person) => quickEdit.open(person)}
				oncompose={replaceComposer}
				{nextDays}
			/>
		{/if}
	{/if}
</div>

{#if notePerson}
	{#key notePerson.id}
		<RosterNotePopover bind:this={noteComposer} {ctx} person={notePerson} onclose={closeNote} />
	{/key}
{/if}

{#if bulkCompose}
	{#key bulkCompose}
		<RosterBulkComposer
			bind:this={bulkComposer}
			{ctx}
			personnelIds={bulkCompose.personnelIds}
			skipped={bulkCompose.skipped}
			heading={bulkCompose.heading}
			anchor={bulkCompose.anchor}
			initialKind={bulkCompose.kind}
			onclose={() => (bulkCompose = null)}
		/>
	{/key}
{/if}

{#if quickEdit.prompt}
	{#await import('./roster/PersonnelQuickEditPrompt.svelte') then { default: QuickEditPrompt }}
		<QuickEditPrompt edit={quickEdit} />
	{/await}
{/if}
