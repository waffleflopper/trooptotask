<script lang="ts">
	import type { CalendarPageContext } from '$features/calendar/contexts/CalendarPageContext.svelte';
	import Calendar from '$features/calendar/components/Calendar.svelte';
	import CalendarAgenda from '$features/calendar/components/calendar-agenda/CalendarAgenda.svelte';
	import CalendarAgendaSkeleton from '$features/calendar/components/calendar-agenda/CalendarAgendaSkeleton.svelte';
	import CalendarWeekSkeleton from '$features/calendar/components/calendar-agenda/CalendarWeekSkeleton.svelte';
	import LongRangeView from '$features/calendar/components/LongRangeView.svelte';
	import CalendarLegend from '$features/calendar/components/calendar-legend/CalendarLegend.svelte';
	import CalendarPopover from '$features/calendar/components/CalendarPopover.svelte';
	import { setCalendarTypeSetup } from '$features/calendar/components/calendarTypeSetup';
	import CalendarTitleRow from '$features/calendar/components/CalendarTitleRow.svelte';
	import CalendarHeaderControls from '$features/calendar/components/CalendarHeaderControls.svelte';
	import { HeaderToolbar } from '$lib/components/patterns/header-toolbar';
	import { IsShortTouch } from '$lib/hooks/is-mobile.svelte';
	import { statusKey } from '$lib/stores/statusKey.svelte';
	import { isOpenedByHistory } from '$lib/web/openingNavigation';
	import { untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { WorkspaceToolbar } from '$lib/components/patterns/workspace-toolbar';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import * as Empty from '$lib/components/ui/empty';
	import { buildCalendarToolbar } from '$features/calendar/utils/calendarToolbarItems';
	import { buildCalendarLanes } from '$features/calendar/utils/calendarLanes';
	import { buildCalendarAgenda, rosterPeople } from '$features/calendar/utils/calendarAgenda';
	import { longRangeDates } from '$features/calendar/utils/calendarRange';
	import { calendarDa6Href } from '$features/calendar/utils/da6View';
	import {
		EMPTY_TASKING_FACTS,
		type CalendarProjection,
		type CalendarTaskingFacts
	} from '$features/calendar/projection/calendarProjection';
	import { commitmentsByPerson } from '$features/calendar/projection/projectionCommitments';
	import {
		buildProjectionLanes,
		suspenseDays,
		type ProjectionLinks,
		type ProjectionRegion
	} from '$features/calendar/projection/projectionLanes';
	import { setProjectionCards, type ProjectionCardRequest } from '$features/calendar/projection/projectionCards';
	import {
		projectionCard,
		type CardStatusAction,
		type TaskingCard
	} from '$features/calendar/projection/projectionCardModel';
	import ProjectionCard from '$features/calendar/components/projection/ProjectionCard.svelte';
	import { transitionTaskingRequest } from '$features/calendar/taskings/taskingRequests';
	import type { TaskingTransition } from '$features/calendar/taskings/taskingModel';
	import { loadAssignPeopleDialog } from '$features/calendar';
	import { personName } from '$features/calendar/taskings/staffing/staffingModel';
	import {
		DRAG_TO_ADD_HINT,
		TAP_TO_ADD_HINT,
		dutyMarkerLegend,
		eventsLegend,
		statusLegend
	} from '$features/calendar/utils/calendarLegend';
	import { beforeRosterForm, dutyPickerOptions } from '$features/calendar/utils/dutyPickerOptions';
	import {
		blockingAvailability,
		dutyConflictReasons,
		findDutyConflicts,
		indexDutyAvailability
	} from '$features/calendar/utils/dutyReadModel';
	import { PlannerRosterRead } from '$features/calendar/contexts/PlannerRosterRead.svelte';
	import { formatDate } from '$lib/utils/dates';
	import { toastStore } from '$lib/stores/toast.svelte';
	import { reportClientFailure } from '$lib/stores/errorReportLedger';
	import { showSubGroupsToggle } from '$lib/stores/showSubGroups.svelte';
	import { hasSubGroups } from '$features/personnel/contracts';
	import { stillInOrganizationLifetime } from '$lib/stores/core';
	import { calendarStore } from '$features/calendar/stores/calendar.svelte';
	import { statusTypesStore } from '$features/calendar/stores/statusTypes.svelte';
	import { availabilityStore } from '$features/calendar/stores/availability.svelte';
	import { specialDaysStore } from '$features/calendar/stores/specialDays.svelte';
	import { pinnedGroupsStore } from '$features/personnel';
	import { dailyAssignmentsStore } from '$features/calendar/stores/dailyAssignments.svelte';

	interface Props {
		ctx: CalendarPageContext;
		data: {
			orgId: string;
			orgUrlSegment?: string;
			orgName: string;
		};
		rangeStatus?: 'ready' | 'loading' | 'error';
		onRetryRange?: () => void;
		projection?: CalendarProjection;
		projectionStatus?: 'ready' | 'loading' | 'error';
		onRetryProjection?: () => void;
		taskingFacts?: CalendarTaskingFacts;
		onTaskingsChanged?: () => Promise<'read' | 'failed' | 'abandoned'>;
	}

	let {
		ctx,
		data,
		rangeStatus = 'ready',
		onRetryRange,
		projection,
		projectionStatus = 'ready',
		onRetryProjection,
		taskingFacts = EMPTY_TASKING_FACTS,
		onTaskingsChanged
	}: Props = $props();

	function getExportData() {
		return {
			personnelByGroup: ctx.exportPBG,
			groups: ctx.scopedGroups,
			availabilityEntries: availabilityStore.items,
			statusTypes: statusTypesStore.items,
			specialDays: specialDaysStore.items,
			assignmentTypes: dailyAssignmentsStore.types,
			assignments: dailyAssignmentsStore.assignments
		};
	}

	function quarterStart(): Date {
		return new Date(calendarStore.year, calendarStore.month, 1);
	}

	async function exportExcel(): Promise<void> {
		const current = stillInOrganizationLifetime();
		try {
			const { exportMonthToExcel, exportQuarterToExcel } = await import('$features/calendar/utils/calendarExport');
			if (ctx.viewMode === '3-month') await exportQuarterToExcel(quarterStart(), getExportData());
			else await exportMonthToExcel(calendarStore.year, calendarStore.month, getExportData());
		} catch (err) {
			if (!current()) return;
			reportClientFailure(err);
			toastStore.error(err instanceof Error ? err.message : 'Excel export failed');
		}
	}

	async function exportPDF(): Promise<void> {
		const current = stillInOrganizationLifetime();
		try {
			const { printMonthCalendar, printQuarterCalendar } = await import('$features/calendar/utils/calendarPrint');
			const options = { ...getExportData(), organizationName: data.orgName };
			if (ctx.viewMode === '3-month') await printQuarterCalendar(quarterStart(), options);
			else await printMonthCalendar(calendarStore.year, calendarStore.month, options);
		} catch (err) {
			if (!current()) return;
			reportClientFailure(err);
			toastStore.error(err instanceof Error ? err.message : 'PDF export failed');
		}
	}

	// On a phone on its side the controls fit one line in the header; Bulk Status keeps its name for a screen reader.
	const shortTouch = new IsShortTouch();
	/** Room the header needs for the period controls (about 22rem) and a toolbar that still shows search, More and Bulk. */
	const CALENDAR_TOOLBAR_REM = 35.25;

	const toolbar = $derived(
		buildCalendarToolbar({
			orgUrlSegment: data.orgUrlSegment ?? data.orgId,
			canManageAvailability: ctx.canManageAvailability,
			canManageAssignments: ctx.canManageAssignments,
			canManageConfig: ctx.canManageConfig,
			showEvents: ctx.showEvents,
			da6Href: ctx.canReadDa6
				? calendarDa6Href(data.orgUrlSegment ?? data.orgId, dailyAssignmentsStore.types, calendarStore.focusDay)
				: null,
			taskingsNeedingAction: projectionStatus === 'ready' ? taskingFacts.needAction : 0,
			groupOptions: ctx.groupFilterOptions.map((option) => ({
				value: option.value,
				label: option.value === '' ? 'Group: All' : `${option.label} (${option.count ?? 0})`
			})),
			groupFilter: ctx.calendarGroupFilter,
			showStatusText: ctx.showStatusText,
			showPersonnelRoles: ctx.showPersonnelRoles,
			showDaysLane: ctx.showDaysLane,
			showEventLanes: ctx.showEventLanes,
			showAssignmentLanes: ctx.showAssignmentLanes,
			showOnboardingToggle: ctx.activeOnboardingPersonnelIds.length > 0,
			showSubGroups: ctx.showGroupHeaders && hasSubGroups(ctx.groupTree) ? showSubGroupsToggle() : null,
			highlightOnboarding: ctx.highlightOnboarding,
			onGroupFilterChange: (value) => ctx.setCalendarGroupFilter(value),
			onToggleStatusText: () => ctx.toggleShowStatusText(),
			onTogglePersonnelRoles: () => ctx.toggleShowPersonnelRoles(),
			onToggleDaysLane: () => ctx.toggleShowDaysLane(),
			onToggleEventLanes: () => ctx.toggleShowEventLanes(),
			onToggleAssignmentLanes: () => ctx.toggleShowAssignmentLanes(),
			onToggleHighlightOnboarding: () => ctx.toggleHighlightOnboarding(),
			statusKey: shortTouch.current
				? {
						kind: 'toggle',
						id: 'show-status-key',
						label: 'Show Status Key',
						pressed: statusKey.shown,
						onPressedChange: (pressed) => (statusKey.shown = pressed)
					}
				: undefined,
			onExportExcel: exportExcel,
			onExportPDF: exportPDF
		})
	);

	const shownEventsLegend = $derived.by(() => {
		const legend = eventsLegend();
		return ctx.showEventLanes
			? legend
			: { ...legend, entries: legend.entries.filter((entry) => entry.key !== 'suspense') };
	});

	const legendStatusTypes = $derived.by(() => {
		const first = viewDates.at(0);
		const last = viewDates.at(-1);
		if (!first || !last) return statusTypesStore.active;
		const [start, end] = [formatDate(first), formatDate(last)];
		const inUse = new Set(
			availabilityStore.items
				.filter((entry) => entry.startDate <= end && entry.endDate >= start)
				.map((entry) => entry.statusTypeId)
		);
		return statusTypesStore.items.filter((status) => !status.archivedAt || inUse.has(status.id));
	});
	const showsGrid = $derived(ctx.viewMode === 'month' || ctx.viewMode === 'week');
	const coarsePointer = new MediaQuery('pointer: coarse', false);

	const legend = $derived([
		...(showsGrid
			? [
					statusLegend(
						legendStatusTypes,
						ctx.canManageAvailability ? (coarsePointer.current ? TAP_TO_ADD_HINT : DRAG_TO_ADD_HINT) : undefined
					),
					dutyMarkerLegend(dailyAssignmentsStore.types)
				]
			: [statusLegend(legendStatusTypes)]),
		...(ctx.showEvents && ctx.viewMode !== 'agenda' ? [shownEventsLegend] : [])
	]);

	const projectionLinks = $derived.by((): ProjectionLinks => {
		const calendarHref = `/org/${data.orgUrlSegment ?? data.orgId}/calendar`;
		return {
			events: `${calendarHref}/events`,
			event: (id) => `${calendarHref}/events/${id}`,
			tasking: (id) => `${calendarHref}/taskings/${id}`
		};
	});
	const today = formatDate(new Date());
	const viewDates = $derived.by(() => {
		switch (ctx.viewMode) {
			case 'month':
				return calendarStore.dates;
			case '3-month':
				return longRangeDates(calendarStore.currentDate);
			case 'week':
			case 'agenda':
				return calendarStore.weekDates;
		}
	});
	const projectionRegion = $derived.by((): ProjectionRegion => {
		if (projectionStatus === 'error') return { kind: 'error', retry: onRetryProjection };
		if (projectionStatus === 'loading' || !projection) return { kind: 'loading' };
		return { kind: 'ready', projection, facts: taskingFacts };
	});
	const projectionLanes = $derived(
		ctx.showEvents && ctx.showEventLanes && viewDates.length > 0
			? buildProjectionLanes({
					dates: viewDates,
					region: projectionRegion,
					links: projectionLinks,
					density: ctx.viewMode === '3-month' ? 'compact' : ctx.viewMode === 'month' ? 'month' : 'week',
					today
				})
			: []
	);
	const headerSuspenses = $derived(
		ctx.showEvents && ctx.showEventLanes && showsGrid && projectionRegion.kind === 'ready'
			? suspenseDays({ dates: viewDates, links: projectionLinks, today }, projectionRegion.projection)
			: undefined
	);

	const period = $derived(`${ctx.viewMode}:${viewDates[0]?.getTime()}`);
	let opened = $state.raw<{ request: ProjectionCardRequest; anchor: HTMLElement; period: string } | null>(null);
	const card = $derived(opened?.period === period ? opened : null);
	let assigning = $state.raw<TaskingCard | null>(null);
	setCalendarTypeSetup(() => ({
		orgUrlSegment: data.orgUrlSegment ?? data.orgId,
		canSetUp: { status: ctx.canManageConfig, assignments: ctx.canConfigureAssignmentTypes }
	}));
	setProjectionCards({ open: (request, anchor) => (opened = { request, anchor, period }) });

	const TRANSITIONS: Record<CardStatusAction, TaskingTransition> = {
		start: { action: 'start' },
		complete: { action: 'complete', note: null },
		unblock: { action: 'unblock' }
	};

	async function changeStatus(tasking: TaskingCard, action: CardStatusAction) {
		const current = stillInOrganizationLifetime();
		try {
			await transitionTaskingRequest(data.orgId, tasking.id, TRANSITIONS[action]);
		} catch {
			return current() ? 'failed' : 'abandoned';
		}
		if (!current()) return 'abandoned';
		await refreshTaskings(current);
		return current() ? 'done' : 'abandoned';
	}

	async function refreshTaskings(current: () => boolean) {
		if ((await onTaskingsChanged?.()) === 'failed' && current())
			toastStore.error('Saved, but the Calendar could not refresh.', undefined, {
				label: 'Retry',
				onClick: () => void refreshTaskings(current)
			});
	}

	function clearFilters() {
		ctx.setCalendarPersonnelSearch('');
		ctx.setCalendarGroupFilter('');
	}

	const scopedPeopleById = $derived(new Map(ctx.allPersonnelFlat.map((person) => [person.id, person])));

	function personLabel(personnelId: string): string {
		const person = scopedPeopleById.get(personnelId);
		return person ? personName(person) : 'A picked Person';
	}

	const groupNames = $derived(Object.fromEntries(ctx.scopedGroups.map((group) => [group.id, group.name])));

	async function loadAssignPeople() {
		const current = stillInOrganizationLifetime();
		try {
			return await loadAssignPeopleDialog();
		} catch (error) {
			if (current()) toastStore.error(error instanceof Error ? error.message : 'Assign people failed to load');
			assigning = null;
			throw error;
		}
	}
	const commitments = $derived(
		ctx.showEvents && projectionRegion.kind === 'ready' && viewDates.length > 0
			? commitmentsByPerson(
					projectionRegion.projection.commitments,
					formatDate(viewDates[0]),
					viewDates.length,
					projectionLinks
				)
			: undefined
	);

	const availabilityByPerson = $derived(
		indexDutyAvailability(blockingAvailability(availabilityStore.items, statusTypesStore.items))
	);
	const unavailableSlots = $derived.by(() => {
		const first = viewDates.at(0);
		const last = viewDates.at(-1);
		if (!first || !last) return undefined;
		return dutyConflictReasons(
			findDutyConflicts({
				assignments: dailyAssignmentsStore.assignments,
				assignmentTypes: dailyAssignmentsStore.types,
				availabilityByPerson,
				range: { rangeStart: formatDate(first), rangeEnd: formatDate(last) }
			}),
			statusTypesStore.items
		);
	});

	const allLanes = $derived(
		buildCalendarLanes({
			dates: viewDates,
			assignmentTypes: dailyAssignmentsStore.types,
			assignments: dailyAssignmentsStore.assignments,
			specialDays: specialDaysStore.items,
			personnel: ctx.allPersonnelFlat,
			groups: ctx.scopedGroups,
			assignmentsLoaded: rangeStatus === 'ready',
			unavailable: unavailableSlots,
			actions: ctx.canManageAssignments
				? {
						openDay:
							rangeStatus === 'ready' ? (typeId, date, anchor) => ctx.openDutyPicker(typeId, date, anchor) : undefined,
						editDay: (date) => ctx.handleDateClick(date)
					}
				: undefined
		})
	);
	const lanes = $derived(
		allLanes.filter((lane) => (lane.kind === 'days' ? ctx.showDaysLane : ctx.showAssignmentLanes))
	);

	type PeriodRegion = { kind: 'ready' } | { kind: 'loading' } | { kind: 'error'; retry?: () => void };
	const weekPeriod = $derived(ctx.viewMode === 'week' || ctx.viewMode === 'agenda');
	const scrollsWithPage = $derived(ctx.viewMode === 'agenda');
	// Only the Agenda follows Today to its card. The other views have their own way of showing it.
	let todayShown = $state(untrack(() => ctx.todayPresses));
	$effect(() => {
		if (ctx.viewMode !== 'agenda') todayShown = ctx.todayPresses;
	});

	// Browser Back or Forward put a Calendar it restores where the person left it. A link to the Calendar does not, and
	// neither does choosing the Agenda later. The Agenda can mount after the navigation has ended, so it is asked here.
	let restored = $state(isOpenedByHistory());
	$effect(() => {
		if (ctx.viewMode !== 'agenda') restored = false;
	});

	const periodRegion = $derived.by((): PeriodRegion => {
		if (!weekPeriod || rangeStatus === 'ready') return { kind: 'ready' };
		return rangeStatus === 'error' ? { kind: 'error', retry: onRetryRange } : { kind: 'loading' };
	});

	const agenda = $derived(
		ctx.viewMode === 'agenda'
			? buildCalendarAgenda({
					dates: viewDates,
					people: rosterPeople(ctx.filteredPBG),
					tracks: ctx.availabilityTracks,
					specialDays: specialDaysStore.items,
					assignments: dailyAssignmentsStore.assignments,
					assignmentTypes: dailyAssignmentsStore.types,
					unavailable: unavailableSlots
				})
			: []
	);

	const barPopover = $derived(ctx.popover?.kind === 'duty' ? null : ctx.popover);
	const popoverEntry = $derived(
		ctx.popover?.kind === 'entry' ? { personId: ctx.popover.person.id, entryId: ctx.popover.entryId } : null
	);
	const quickAddSelection = $derived(
		ctx.popover?.kind === 'quick-add'
			? { personId: ctx.popover.person.id, startDate: ctx.popover.startDate, endDate: ctx.popover.endDate }
			: null
	);

	$effect(() => {
		void [viewDates[0]?.getTime(), ctx.viewMode];
		untrack(() => ctx.closePopover());
	});

	const rosterRead = new PlannerRosterRead();
	const dayRequest = (typeId: string, date: string) => ({
		orgId: data.orgId,
		typeId,
		date,
		today: formatDate(new Date())
	});

	const dutyPick = $derived.by(() => {
		const pick = ctx.popover?.kind === 'duty' ? ctx.popover : null;
		const type = pick && dailyAssignmentsStore.types.find((candidate) => candidate.id === pick.typeId);
		if (!pick || !type || type.archivedAt) return null;
		const dateKey = formatDate(pick.date);
		const current = dailyAssignmentsStore.assignments.find(
			(assignment) => assignment.date === dateKey && assignment.assignmentTypeId === type.id
		);
		const counted = type.assignTo === 'personnel' && ctx.seesRosterCounts;
		const read = counted ? rosterRead.day(dayRequest(type.id, dateKey)) : undefined;
		return {
			...pick,
			type,
			dateKey,
			counted,
			counts: counted
				? {
						status: read?.status ?? 'loading',
						stale: read?.status === 'ready' && read.stale === true,
						onRetry: () => rosterRead.retryDay(dayRequest(type.id, dateKey)),
						before: beforeRosterForm(read?.status === 'ready' ? read.day : undefined)
					}
				: undefined,
			options: dutyPickerOptions({
				type,
				dateKey,
				personnel: ctx.allPersonnelFlat,
				groups: ctx.scopedGroups,
				availabilityByPerson,
				statusTypes: statusTypesStore.items,
				roster: read?.status === 'ready' ? (read.day ?? undefined) : undefined,
				unreadRoster: counted && read?.status !== 'ready' ? (read?.status ?? 'loading') : undefined,
				currentAssigneeId: current?.assigneeId
			})
		};
	});

	const dutyPickDay = $derived(dutyPick?.counted ? `${dutyPick.type.id}|${dutyPick.dateKey}` : null);
	$effect(() => {
		if (!dutyPickDay) return;
		const [typeId, dateKey] = dutyPickDay.split('|');
		rosterRead.loadDay(dayRequest(typeId, dateKey));
	});

	async function loadDutyPicker() {
		const current = stillInOrganizationLifetime();
		try {
			return await import('$features/calendar/components/DutyPicker.svelte');
		} catch (error) {
			if (current()) toastStore.error(error instanceof Error ? error.message : 'Duty picker failed to load');
			ctx.closePopover();
			throw error;
		}
	}

	async function loadAvailabilityModal() {
		const current = stillInOrganizationLifetime();
		try {
			return await import('$features/calendar/components/AvailabilityModal.svelte');
		} catch (error) {
			if (current()) toastStore.error(error instanceof Error ? error.message : 'Availability editor failed to load');
			ctx.closeEditor();
			throw error;
		}
	}

	async function loadDailyAssignmentModal() {
		const current = stillInOrganizationLifetime();
		try {
			return await import('$features/calendar/components/DailyAssignmentModal.svelte');
		} catch (error) {
			if (current())
				toastStore.error(error instanceof Error ? error.message : 'Daily assignment editor failed to load');
			ctx.closeAssignmentModal();
			throw error;
		}
	}
</script>

{#snippet rangeError(retry: (() => void) | undefined)}
	<Alert.Root variant="destructive" role="status" aria-live="polite">
		<Alert.Description>Additional calendar data is temporarily unavailable.</Alert.Description>
		<Alert.Action>
			<Button type="button" variant="destructive" size="sm" onclick={retry}>Retry calendar load</Button>
		</Alert.Action>
	</Alert.Root>
{/snippet}

<svelte:head>
	<title>Calendar - Troop to Task</title>
</svelte:head>

<div class="flex h-full flex-col bg-background max-md:h-auto">
	{#if !ctx.canViewCalendar}
		<Empty.Root class="m-4 min-h-80 w-auto sm:m-6">
			<Empty.Header>
				<Empty.Title>Access Restricted</Empty.Title>
				<Empty.Description>
					You don't have permission to view this area. Contact your unit admin for access.
				</Empty.Description>
			</Empty.Header>
		</Empty.Root>
	{:else}
		<div
			class={[
				'flex flex-1 overflow-hidden p-3 max-md:overflow-visible short-touch:px-3 short-touch:pt-1 sm:px-6 sm:pt-4 sm:pb-5',
				!scrollsWithPage && 'max-md:pb-0'
			]}
		>
			<section
				class="flex h-full w-full flex-col gap-3 overflow-hidden max-md:min-w-0 max-md:overflow-visible short-touch:gap-1 sm:gap-4"
			>
				<!-- A phone on its side swaps this block for the header controls below; its heading stays for a screen reader. -->
				<h1 class="hidden short-touch:sr-only short-touch:block">Calendar</h1>
				<div class="contents short-touch:hidden">
					<CalendarTitleRow
						view={ctx.viewMode}
						anchor={calendarStore.focusDay}
						today={ctx.todayAvailability}
						orgName={data.orgName}
						personnelCount={ctx.allPersonnelFlat.length}
						onAnchorChange={(anchor) => calendarStore.goToDay(anchor)}
						onToday={() => ctx.requestToday()}
						onViewChange={(view) => ctx.setViewMode(view)}
					/>
				</div>

				<HeaderToolbar needsRem={CALENDAR_TOOLBAR_REM} guess>
					<div data-header-toolbar-lead class="hidden short-touch:block">
						<CalendarHeaderControls
							view={ctx.viewMode}
							anchor={calendarStore.focusDay}
							onAnchorChange={(anchor) => calendarStore.goToDay(anchor)}
							onToday={() => ctx.requestToday()}
							onViewChange={(view) => ctx.setViewMode(view)}
						/>
					</div>
					<WorkspaceToolbar
						ariaLabel="Calendar controls"
						items={toolbar.items}
						primary={shortTouch.current && toolbar.primary
							? { ...toolbar.primary, label: 'Bulk', ariaLabel: 'Bulk Status' }
							: toolbar.primary}
						search={{
							label: 'Search by name, rank, MOS, role, or group',
							placeholder: 'Search name, rank, MOS, role, or group...',
							value: ctx.calendarPersonnelSearch,
							placement: 'after-filters',
							onValueChange: (value) => ctx.setCalendarPersonnelSearch(value)
						}}
					/>
				</HeaderToolbar>

				{#if !weekPeriod && rangeStatus === 'loading'}
					<Alert.Root role="status" aria-live="polite">
						<Alert.Description>Loading additional calendar dates...</Alert.Description>
					</Alert.Root>
				{:else if !weekPeriod && rangeStatus === 'error'}
					{@render rangeError(onRetryRange)}
				{/if}

				{#if ctx.lossWarningsUnavailable}
					<Alert.Root role="status">
						<Alert.Description>Loss warnings could not be loaded, so ETS and PCS flags are not shown.</Alert.Description
						>
						<Alert.Action>
							<Button type="button" variant="outline" size="sm" onclick={() => window.location.reload()}
								>Reload page</Button
							>
						</Alert.Action>
					</Alert.Root>
				{/if}

				{#if periodRegion.kind === 'loading'}
					<div
						class={[
							'flex min-h-0 flex-1 flex-col overflow-hidden',
							ctx.viewMode === 'week' && 'max-md:fill-below-header max-md:order-1 max-md:flex-none'
						]}
						role="status"
						aria-live="polite"
					>
						<span class="sr-only">Loading additional calendar dates...</span>
						{#if ctx.viewMode === 'week'}
							<CalendarWeekSkeleton />
						{:else}
							<div class="min-h-0 flex-1 overflow-y-auto"><CalendarAgendaSkeleton /></div>
						{/if}
					</div>
				{:else if periodRegion.kind === 'error'}
					{@render rangeError(periodRegion.retry)}
				{:else if ctx.viewMode === '3-month'}
					<LongRangeView
						startDate={calendarStore.currentDate}
						personnelByGroup={ctx.filteredPBG}
						tracks={ctx.availabilityTracks}
						specialDays={specialDaysStore.items}
						lanes={projectionLanes}
						{commitments}
						todayPresses={ctx.todayPresses}
						onDateColumnClick={(date) => ctx.navigateToMonth(date)}
						onOpenEntry={(person, entry, anchor) => ctx.openEntry(person, entry.id, anchor)}
						onOpenOverflow={(person, entryIds, anchor) => ctx.openOverflow(person, entryIds, anchor)}
					/>
				{:else if ctx.viewMode === 'agenda'}
					<CalendarAgenda
						days={agenda}
						rosterEmpty={ctx.rosterEmpty}
						onClearFilters={clearFilters}
						personnelHref={`/org/${data.orgUrlSegment ?? data.orgId}/personnel`}
						onDutyClick={ctx.canManageAssignments ? (date) => ctx.handleDateClick(date) : undefined}
						onAddStatus={ctx.canAddStatus ? (date) => ctx.openAddStatus(date) : undefined}
						onOpenEntry={(person, entry, anchor) => ctx.openEntry(person, entry.id, anchor)}
						{popoverEntry}
						todayRequested={ctx.todayPresses !== todayShown}
						onTodayShown={() => (todayShown = ctx.todayPresses)}
						{restored}
					/>
				{:else}
					<Calendar
						dates={viewDates}
						personnelByGroup={ctx.filteredPBG}
						rosterEmpty={ctx.rosterEmpty}
						onClearFilters={clearFilters}
						tracks={ctx.availabilityTracks}
						specialDays={specialDaysStore.items}
						pinnedGroupIds={pinnedGroupsStore.list}
						assignmentTypes={dailyAssignmentsStore.types}
						assignments={dailyAssignmentsStore.assignments}
						lanes={[...projectionLanes, ...lanes]}
						suspenses={headerSuspenses}
						{commitments}
						todayPresses={ctx.todayPresses}
						activeOnboardingPersonnelIds={ctx.activeOnboardingPersonnelIds}
						highlightOnboarding={ctx.highlightOnboarding}
						canEdit={ctx.canManageAvailability}
						canEditAssignments={ctx.canManageAssignments}
						showStatusText={ctx.showStatusText}
						phoneCodes={ctx.viewMode === 'month'}
						showPersonnelRoles={ctx.showPersonnelRoles}
						upcomingLossMap={ctx.upcomingLossMap}
						personnelHref={`/org/${data.orgUrlSegment ?? data.orgId}/personnel`}
						showGroupHeaders={ctx.showGroupHeaders}
						onCellClick={(person, date) => ctx.handleCellClick(person, date)}
						onPersonClick={(person) => ctx.handlePersonClick(person)}
						onPinToggle={ctx.canPinGroups ? (groupId) => ctx.handlePinToggle(groupId) : undefined}
						onDateClick={(date) => ctx.handleDateClick(date)}
						onMarkerClick={(date) => ctx.handleDateClick(date)}
						onOpenEntry={(person, entry, anchor) => ctx.openEntry(person, entry.id, anchor)}
						onOpenOverflow={(person, entryIds, anchor) => ctx.openOverflow(person, entryIds, anchor)}
						canEditAvailabilityFor={(person) => ctx.canManageAvailabilityFor(person)}
						{popoverEntry}
						{quickAddSelection}
						saving={ctx.savingAvailability}
						onQuickAdd={(person, startDate, endDate, anchor) => ctx.openQuickAdd(person, startDate, endDate, anchor)}
						onResize={(person, entry, startDate, endDate) =>
							ctx.saveAvailability({
								kind: 'update',
								entry,
								changes: { statusTypeId: entry.statusTypeId, startDate, endDate, note: entry.note ?? null }
							})}
					/>
				{/if}
				<CalendarLegend sources={legend} aboveGrid={!scrollsWithPage} hiddenSideways={!statusKey.shown} />
			</section>
		</div>
	{/if}
</div>

{#if card && projectionRegion.kind === 'ready'}
	{@const ready = projectionRegion}
	{#key card}
		<ProjectionCard
			request={card.request}
			anchor={card.anchor}
			{today}
			cardFor={(target) => projectionCard(target, ready.projection, ready.facts, projectionLinks)}
			groupName={(groupId) => groupNames[groupId] ?? 'Another group'}
			personName={personLabel}
			canAddTasking={ctx.canAddTaskings}
			canManage={(tasking) => ctx.canManageTasking(tasking.responsibility)}
			onStatus={changeStatus}
			onAssign={(tasking) => {
				opened = null;
				assigning = tasking;
			}}
			onClose={() => (opened = null)}
		/>
	{/key}
{/if}

{#if assigning}
	{@const tasking = assigning}
	{#await loadAssignPeople() then { default: AssignPeopleDialog }}
		<AssignPeopleDialog
			orgId={data.orgId}
			tasking={{
				id: tasking.id,
				responsibility: tasking.responsibility,
				requirement: tasking.required === null ? null : { count: tasking.required, qualifications: null }
			}}
			groups={ctx.scopedGroups}
			onSaved={() => {
				assigning = null;
				return refreshTaskings(stillInOrganizationLifetime());
			}}
			onClose={() => (assigning = null)}
		/>
	{:catch}
		<span class="sr-only">Assign people failed to load.</span>
	{/await}
{/if}

{#if ctx.editor}
	{@const request = ctx.editor}
	{#key request}
		{#await loadAvailabilityModal() then { default: AvailabilityModal }}
			<AvailabilityModal
				{request}
				statusTypes={statusTypesStore.items}
				defaultStatusTypeId={ctx.defaultStatusTypeId}
				existingEntries={availabilityStore.items}
				saving={ctx.savingAvailability}
				entryHeld={ctx.editorEntryHeld}
				onSave={(change) => ctx.saveAvailability(change)}
				onClose={() => ctx.closeEditor()}
			/>
		{:catch}
			<span class="sr-only">Availability editor failed to load.</span>
		{/await}
	{/key}
{/if}

{#if barPopover}
	{@const popover = barPopover}
	{#key popover}
		<CalendarPopover
			{popover}
			statusTypes={statusTypesStore.active}
			defaultStatusTypeId={ctx.defaultStatusTypeId}
			spans={ctx.availabilityTracks.spans(popover.person.id)}
			canEdit={ctx.canManageAvailabilityFor(popover.person)}
			anchorHasResizeGrips={showsGrid &&
				!ctx.savingAvailability &&
				popover.kind === 'entry' &&
				popover.anchor.dataset.entryId === popover.entryId}
			saving={ctx.savingAvailability}
			onSave={(change) => ctx.saveAvailability(change)}
			onEdit={(request) => ctx.openEditor(request)}
			onOpenEntry={(entryId) => ctx.openEntry(popover.person, entryId, popover.anchor)}
			onClose={() => ctx.closePopover()}
		/>
	{/key}
{/if}

{#if dutyPick}
	{#key dutyPick.anchor}
		{#await loadDutyPicker() then { default: DutyPicker }}
			<DutyPicker
				typeName={dutyPick.type.name}
				assignTo={dutyPick.type.assignTo}
				date={dutyPick.date}
				anchor={dutyPick.anchor}
				options={dutyPick.options}
				counts={dutyPick.counts}
				onAssign={(assigneeId) => dailyAssignmentsStore.setAssignment(dutyPick.dateKey, dutyPick.type.id, assigneeId)}
				onClose={() => ctx.closePopover()}
			/>
		{:catch}
			<span class="sr-only">Duty picker failed to load.</span>
		{/await}
	{/key}
{/if}

{#if ctx.assignmentDate}
	{#await loadDailyAssignmentModal() then { default: DailyAssignmentModal }}
		<DailyAssignmentModal
			date={ctx.assignmentDate}
			assignmentTypes={dailyAssignmentsStore.types}
			assignments={dailyAssignmentsStore.assignments}
			personnelByGroup={ctx.personnelByGroup}
			groups={ctx.scopedGroups}
			{availabilityByPerson}
			statusTypes={statusTypesStore.items}
			onSetAssignment={(date, typeId, assigneeId) => dailyAssignmentsStore.setAssignment(date, typeId, assigneeId)}
			onRemoveAssignment={(date, typeId) => dailyAssignmentsStore.removeAssignment(date, typeId)}
			onClose={() => ctx.closeAssignmentModal()}
		/>
	{:catch}
		<span class="sr-only">Daily assignment editor failed to load.</span>
	{/await}
{/if}
