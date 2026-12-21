<script lang="ts">
	import { personFullName } from '$lib/domain/personName';
	import type { AvailabilityEntry } from '$features/calendar/contracts';
	import { fitMarkers } from '$lib/components/patterns/calendar-bars';
	import type { CalendarBar, CalendarBarLayout } from '$features/calendar/utils/calendarBars';
	import type { CalendarCellMarkerState, CalendarDateHeaderState } from '$features/calendar/utils/calendarRenderState';
	import type { CommitmentSegment } from '$features/calendar/projection/projectionCommitments';
	import type { Personnel, UpcomingLossRecord } from '$features/personnel/contracts';
	import { Button } from '$lib/components/ui/button';
	import { CalendarDayCell, dayTone } from '$lib/components/ui/calendar-grid';
	import AssignmentCodeChip from './AssignmentCodeChip.svelte';
	import BarTrack from './calendar-bars/BarTrack.svelte';

	const NO_MARKERS: ReadonlyMap<number, readonly CalendarCellMarkerState[]> = new Map();

	interface Props {
		person: Personnel;
		days: readonly CalendarDateHeaderState[];
		layout: CalendarBarLayout;
		selectedEntryId?: string | null;
		selection?: { start: number; end: number } | null;
		markers?: ReadonlyMap<number, readonly CalendarCellMarkerState[]>;
		commitments?: readonly CommitmentSegment[];
		onboarding?: boolean;
		highlightOnboarding?: boolean;
		loss?: UpcomingLossRecord;
		showPersonnelRoles?: boolean;
		phoneCodes?: boolean;
		onCellClick?: (person: Personnel, date: Date) => void;
		onMarkerClick?: (date: Date) => void;
		onPersonClick?: (person: Personnel) => void;
		onOpenEntry?: (person: Personnel, entry: AvailabilityEntry, anchor: HTMLElement) => void;
		onOpenOverflow?: (person: Personnel, entryIds: readonly string[], anchor: HTMLElement) => void;
		onPressDay?: (event: PointerEvent, person: Personnel, row: HTMLElement) => void;
		onPressEdge?: (
			event: PointerEvent,
			person: Personnel,
			bar: CalendarBar,
			edge: 'start' | 'end',
			row: HTMLElement
		) => void;
	}

	let {
		person,
		days,
		layout,
		selectedEntryId = null,
		selection = null,
		markers = NO_MARKERS,
		commitments,
		onboarding = false,
		highlightOnboarding = true,
		loss,
		showPersonnelRoles = false,
		phoneCodes = false,
		onCellClick,
		onMarkerClick,
		onPersonClick,
		onOpenEntry,
		onOpenOverflow,
		onPressDay,
		onPressEdge
	}: Props = $props();

	let rowEl: HTMLDivElement;

	function pressDay(event: PointerEvent) {
		if ((event.target as Element).closest('[data-slot="calendar-day-cell"]')) onPressDay?.(event, person, rowEl);
	}

	const personLabel = $derived(personFullName(person));
	const fitted = $derived(fitMarkers(layout, [...markers.keys()]));
	const tintCells = $derived(onboarding && highlightOnboarding);

	function cellTitle(index: number, holidayName: string | undefined) {
		const names = markers.get(index)?.map((marker) => marker.name) ?? [];
		return [holidayName, ...names].filter(Boolean).join('\n') || undefined;
	}
</script>

<div
	bind:this={rowEl}
	role="presentation"
	data-person-id={person.id}
	onpointerdown={onPressDay && pressDay}
	class="personnel-row relative grid h-full w-full min-w-[calc(var(--calendar-personnel-column-width)+(var(--calendar-cell-width)*var(--dates-count)))] items-stretch [grid-template-columns:var(--calendar-personnel-column-width)_repeat(var(--dates-count),minmax(var(--calendar-cell-width),1fr))]"
>
	<div class="sticky left-0 z-3 h-full border-r border-b border-border bg-card">
		<Button variant="cell" size="none" class="size-full justify-start" onclick={() => onPersonClick?.(person)}>
			<span
				class="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left max-md:flex-col max-md:items-stretch max-md:justify-center max-md:gap-0 max-md:overflow-hidden max-md:px-1.5 max-md:py-0 md:px-3"
			>
				<!-- A phone's first line: rank and first name give way to the badge, the first name before the rank. -->
				<span class="flex min-w-8 shrink-0 items-baseline gap-1 sm:min-w-10">
					<span class="min-w-0 flex-1 truncate eyebrow font-semibold text-primary md:flex-none">
						{person.rank}
						<span class="font-body text-xs font-normal tracking-normal text-muted-foreground normal-case md:hidden"
							>{person.firstName}</span
						>
					</span>
					{#if loss}
						<span
							class={[
								'shrink-0 rounded-md px-1 eyebrow leading-tight font-semibold md:hidden',
								loss.triggerType === 'ETS'
									? 'bg-warning-muted text-warning-foreground'
									: 'bg-muted text-muted-foreground'
							]}
							title="{loss.triggerType} in {loss.daysRemaining} day{loss.daysRemaining === 1 ? '' : 's'}"
							>{loss.triggerType === 'ETS' ? 'ETS' : 'PCS'}</span
						>
					{/if}
				</span>
				<span class="flex min-w-0 flex-col overflow-hidden">
					<span class="flex min-w-0 items-center">
						<span class="overflow-hidden text-sm font-semibold text-ellipsis whitespace-nowrap text-foreground"
							>{person.lastName}<span class="max-md:hidden">, {person.firstName}</span></span
						>
						{#if onboarding}
							<span class="ml-1.5 size-2 shrink-0 rounded-sm bg-primary" title="Active onboarding"></span>
						{/if}
						{#if loss}
							<span
								class={[
									'ml-1.5 shrink-0 rounded-md px-1 py-px eyebrow leading-tight font-semibold max-md:hidden',
									loss.triggerType === 'ETS'
										? 'bg-warning-muted text-warning-foreground'
										: 'bg-muted text-muted-foreground'
								]}
								data-testid="loss-indicator-{person.id}"
								title="{loss.triggerType} in {loss.daysRemaining} day{loss.daysRemaining === 1 ? '' : 's'}"
								>{loss.triggerType === 'ETS' ? 'ETS' : 'PCS'}</span
							>
						{/if}
						{#if showPersonnelRoles && person.clinicRole}
							<!-- A phone from 640px wide has no third line to spare, so the role follows the surname. It keeps room for a few letters, and the surname gives way. -->
							<span class="min-w-12 flex-1 overflow-hidden max-sm:hidden md:hidden">
								<span class="block truncate pl-1.5 eyebrow">{person.clinicRole}</span>
							</span>
						{/if}
					</span>
					{#if showPersonnelRoles && person.clinicRole}
						<span class="overflow-hidden eyebrow text-ellipsis whitespace-nowrap max-md:hidden">
							{person.clinicRole}
						</span>
					{/if}
				</span>
			</span>
		</Button>
	</div>
	{#each days as day, index (day.dateKey)}
		<CalendarDayCell
			tone={dayTone({ ...day, onboarding: tintCells })}
			class="h-full min-h-9 w-full overflow-hidden max-sm:min-w-[var(--calendar-cell-width)]"
			title={cellTitle(index, day.holidayName)}
			data-day={index}
			aria-label="{personLabel}, {day.dateLabel}"
			onclick={() => onCellClick?.(person, day.date)}
		/>
	{/each}
	<BarTrack
		layout={fitted.layout}
		{personLabel}
		size="month"
		{phoneCodes}
		{selectedEntryId}
		{selection}
		markers={fitted.markers}
		{commitments}
		onPressEdge={onPressEdge && ((event, bar, edge) => onPressEdge(event, person, bar, edge, rowEl))}
		onOpenEntry={onOpenEntry && ((entry, anchor) => onOpenEntry(person, entry, anchor))}
		onOpenOverflow={onOpenOverflow && ((entryIds, anchor) => onOpenOverflow(person, entryIds, anchor))}
	>
		{#snippet marker(index)}
			{@const [first, ...more] = markers.get(index)!}
			{@const day = days[index]}
			{@const label = `${personLabel}, ${day.dateLabel}`}
			{@const open = onMarkerClick && (() => onMarkerClick(day.date))}
			{@const action = open ? '. Edit assignments' : ''}
			<AssignmentCodeChip
				code={first.shortName}
				color={first.color}
				label={`${first.name}, ${label}${action}`}
				onclick={open}
			/>
			{#if more.length > 0}
				<AssignmentCodeChip
					code={`+${more.length}`}
					color="var(--muted-foreground)"
					label={`${more.length} more: ${more.map((item) => item.name).join(', ')}, ${label}${action}`}
					onclick={open}
				/>
			{/if}
		{/snippet}
	</BarTrack>
</div>
