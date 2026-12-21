<script lang="ts">
	import type { Personnel } from '$features/personnel/contracts';
	import type { CalendarLane } from '$features/calendar/utils/calendarLanes';
	import { commitmentsOf, type CommitmentsByPerson } from '$features/calendar/projection/projectionCommitments';
	import CalendarLanes from './calendar-lanes/CalendarLanes.svelte';
	import type { AvailabilityEntry, SpecialDay } from '$features/calendar/contracts';
	import { getMonthDates, getMonthName, addMonths } from '$lib/utils/dates';
	import BarTrack from './calendar-bars/BarTrack.svelte';
	import type { AvailabilityTracks } from '$features/calendar/utils/availabilityTracks';
	import { dayWindow } from '$lib/utils/dayNumber';
	import type { LabelPolicy } from '$lib/components/patterns/calendar-bars';
	import { buildCalendarDays } from '$features/calendar/utils/calendarRenderState';
	import { buildVirtualRowLayout, getVisibleVirtualRows } from '$features/calendar/utils/virtualRows';
	import { CalendarDayCell, dayTone } from '$lib/components/ui/calendar-grid';
	import { untrack } from 'svelte';
	import { pageFirst } from '$lib/components/ui/virtual-list';
	import { scrollLeftToRevealColumn } from '$features/calendar/utils/revealColumn';

	const MIN_DAY_PX = 10;
	const GROUP_ROW_HEIGHT = 18;
	const PERSON_ROW_HEIGHT = 30;
	const DEFAULT_VIEWPORT_HEIGHT = 720;
	const ROW_OVERSCAN_PX = PERSON_ROW_HEIGHT * 8;

	interface GroupData {
		groupId: string | null;
		group: string;
		personnel: Personnel[];
	}

	interface Props {
		startDate: Date;
		personnelByGroup: GroupData[];
		tracks: AvailabilityTracks;
		specialDays: SpecialDay[];
		lanes?: readonly CalendarLane[];
		commitments?: CommitmentsByPerson;
		todayPresses?: number;
		onDateColumnClick?: (date: Date) => void;
		onOpenEntry?: (person: Personnel, entry: AvailabilityEntry, anchor: HTMLElement) => void;
		onOpenOverflow?: (person: Personnel, entryIds: readonly string[], anchor: HTMLElement) => void;
	}

	let {
		startDate,
		personnelByGroup,
		tracks,
		specialDays,
		lanes = [],
		commitments,
		todayPresses = 0,
		onDateColumnClick,
		onOpenEntry,
		onOpenOverflow
	}: Props = $props();

	const viewStartDate = $derived(new Date(startDate.getFullYear(), startDate.getMonth(), 1));
	let scrollAreaEl: HTMLDivElement;
	let rosterRowsEl: HTMLDivElement;
	let scrollTop = $state(0);
	let viewportHeight = $state(DEFAULT_VIEWPORT_HEIGHT);
	let rosterOffsetTop = $state(0);
	let scrollAreaWidth = $state(0);
	let personnelHeaderEl: HTMLDivElement;
	let personnelColumnWidth = $state(0);

	const months = $derived.by(() => {
		const result = [];
		for (let i = 0; i < 3; i++) {
			const monthDate = addMonths(viewStartDate, i);
			result.push({
				year: monthDate.getFullYear(),
				month: monthDate.getMonth(),
				name: getMonthName(monthDate.getMonth()),
				dates: getMonthDates(monthDate.getFullYear(), monthDate.getMonth())
			});
		}
		return result;
	});

	const days = $derived(
		buildCalendarDays(
			months.flatMap((month) => month.dates),
			specialDays
		)
	);
	const visibleDays = $derived(dayWindow(days[0].dateKey, days.length));
	const dayPx = $derived(Math.max(MIN_DAY_PX, Math.floor((scrollAreaWidth - personnelColumnWidth) / days.length)));
	const policy: LabelPolicy = $derived({ view: '3-month', dayPx });

	const rosterRows = $derived.by(() => {
		const rows: (
			| { type: 'group'; key: string; group: string; height: number }
			| { type: 'person'; key: string; person: Personnel; height: number }
		)[] = [];

		for (const grp of personnelByGroup) {
			if (grp.personnel.length === 0) continue;
			rows.push({
				type: 'group',
				key: `group:${grp.groupId ?? ''}`,
				group: grp.group,
				height: GROUP_ROW_HEIGHT
			});

			for (const person of grp.personnel) {
				rows.push({
					type: 'person',
					key: `person:${person.id}`,
					person,
					height: PERSON_ROW_HEIGHT
				});
			}
		}

		return rows;
	});

	const rosterLayout = $derived.by(() => buildVirtualRowLayout(rosterRows));

	const visibleRosterRows = $derived.by(() =>
		getVisibleVirtualRows(rosterLayout.rows, scrollTop, viewportHeight, ROW_OVERSCAN_PX, rosterOffsetTop)
	);

	function getRosterOffsetTop() {
		if (!scrollAreaEl || !rosterRowsEl) return 0;

		const scrollAreaRect = scrollAreaEl.getBoundingClientRect();
		const rosterRect = rosterRowsEl.getBoundingClientRect();
		const hasBrowserGeometry =
			scrollAreaRect.height > 0 || rosterRect.height > 0 || scrollAreaRect.top !== 0 || rosterRect.top !== 0;

		if (hasBrowserGeometry) {
			return Math.max(0, rosterRect.top - scrollAreaRect.top + scrollAreaEl.scrollTop);
		}

		return rosterRowsEl.offsetTop;
	}

	function updateScrollMetrics() {
		if (!scrollAreaEl) return;

		scrollTop = scrollAreaEl.scrollTop;
		viewportHeight = scrollAreaEl.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
	}

	function updateLayoutMetrics() {
		updateScrollMetrics();
		rosterOffsetTop = getRosterOffsetTop();
		scrollAreaWidth = scrollAreaEl.clientWidth;
		personnelColumnWidth = personnelHeaderEl.offsetWidth;
	}

	function handleScroll() {
		updateScrollMetrics();
	}

	let revealedPresses = -1;

	function revealToday() {
		const index = days.findIndex((day) => day.today);
		if (index < 0) return;
		const target = scrollLeftToRevealColumn({
			scrollLeft: scrollAreaEl.scrollLeft,
			clientWidth: scrollAreaEl.clientWidth,
			leadingWidth: personnelColumnWidth,
			columnWidth: (scrollAreaEl.scrollWidth - personnelColumnWidth) / days.length,
			index
		});
		if (target !== null) scrollAreaEl.scrollLeft = target;
	}

	$effect(() => {
		const requests = todayPresses;
		if (scrollAreaWidth === 0 || requests === revealedPresses) return;
		revealedPresses = requests;
		untrack(revealToday);
	});

	$effect(() => {
		if (!scrollAreaEl) return;

		if (typeof ResizeObserver === 'undefined') {
			updateLayoutMetrics();
			return;
		}

		const observer = new ResizeObserver(() => {
			updateLayoutMetrics();
		});
		observer.observe(scrollAreaEl);
		if (rosterRowsEl) observer.observe(rosterRowsEl);

		return () => observer.disconnect();
	});
</script>

<div
	class="flex flex-1 flex-col overflow-hidden max-md:fill-below-header max-md:order-1 max-md:flex-none rounded-lg border bg-card text-card-foreground [--calendar-personnel-column-width:calc(var(--spacing)*40)] max-sm:[--calendar-personnel-column-width:calc(var(--spacing)*30)]"
	style:--dates-count={days.length}
>
	<div
		class="flex-1 overflow-auto bg-card max-md:data-page-first:overflow-y-hidden"
		bind:this={scrollAreaEl}
		onscroll={handleScroll}
		{@attach pageFirst}
	>
		<div
			class="flex min-w-[calc(var(--calendar-personnel-column-width)+10px*var(--dates-count))] flex-col [--long-range-columns:var(--calendar-personnel-column-width)_repeat(var(--dates-count),minmax(10px,1fr))]"
		>
			<div class="sticky top-0 z-10 grid [grid-template-columns:var(--long-range-columns)] border-b bg-muted">
				<div
					bind:this={personnelHeaderEl}
					class="sticky left-0 z-20 flex min-h-9 items-center border-r bg-muted px-3 py-2 eyebrow font-semibold"
				>
					Personnel
				</div>
				{#each months as month (`${month.year}-${month.month}`)}
					<div
						class="col-(--month-span) flex min-h-9 min-w-0 items-center overflow-hidden border-l px-1.5 py-2 eyebrow font-semibold whitespace-nowrap text-foreground"
						style:--month-span="span {month.dates.length}"
					>
						{month.name}
						{month.year}
					</div>
				{/each}
			</div>

			{#snippet dateRow()}
				<div
					class={[
						'grid [grid-template-columns:var(--long-range-columns)] border-b bg-card short-coarse:sticky short-coarse:top-9 short-coarse:z-9',
						lanes.length === 0 && 'sticky top-9 z-9'
					]}
				>
					<div class="sticky left-0 z-10 min-h-8 border-r bg-card px-3"></div>
					{#each days as day, index (day.dateKey)}
						{@const month = months.find((item) => item.month === day.date.getMonth())}
						<CalendarDayCell
							tone={dayTone(day)}
							mark={day.today ? 'today' : 'none'}
							bordered={false}
							weekStart={day.date.getDay() === 1}
							class="flex h-8 overflow-visible max-sm:h-9"
							aria-label={day.dateLabel}
							title={day.specialDay?.name ?? `Jump to ${month?.name} ${month?.year}`}
							onclick={() => onDateColumnClick?.(day.date)}
						>
							{#if day.date.getDay() === 1 || index === 0}
								<span
									class="relative z-2 self-center pl-0.5 font-mono text-xs font-semibold whitespace-nowrap text-muted-foreground"
									>{day.dayOfMonth}</span
								>
							{/if}
						</CalendarDayCell>
					{/each}
				</div>
			{/snippet}

			{#if lanes.length === 0}
				{@render dateRow()}
			{:else}
				<!-- On a phone on its side the lanes scroll away and only the date row stays. -->
				<div class="sticky top-9 z-9 bg-card short-coarse:contents [--calendar-cell-width:calc(var(--spacing)*2.5)]">
					{@render dateRow()}
					<CalendarLanes {lanes} headerCells={days} />
				</div>
			{/if}

			<div
				class="relative h-(--roster-height)"
				bind:this={rosterRowsEl}
				style:--roster-height="{rosterLayout.totalHeight}px"
			>
				<div class="absolute inset-0 grid [grid-template-columns:var(--long-range-columns)]" aria-hidden="true">
					<div></div>
					{#each days as day (day.dateKey)}
						<CalendarDayCell tone={dayTone(day)} bordered={false} weekStart={day.date.getDay() === 1} />
					{/each}
				</div>
				{#each visibleRosterRows as row (row.key)}
					<div
						class="virtual-row absolute top-0 left-0 h-(--row-height) w-full translate-y-(--row-top)"
						style:--row-top="{row.top}px"
						style:--row-height="{row.height}px"
					>
						{#if row.type === 'group'}
							<div class="flex h-full overflow-clip bg-muted">
								<div
									class="sticky left-0 z-2 flex h-full w-[var(--calendar-personnel-column-width)] shrink-0 items-center border-r bg-muted px-3 eyebrow font-semibold"
								>
									{row.group}
								</div>
							</div>
						{:else}
							<div
								class="relative grid h-full [grid-template-columns:var(--long-range-columns)] border-b"
								data-person-id={row.person.id}
							>
								<div class="sticky left-0 z-2 flex h-full items-center gap-1 border-r bg-card px-3 text-sm">
									<span class="eyebrow font-semibold text-primary">{row.person.rank}</span>
									<span class="overflow-hidden text-ellipsis whitespace-nowrap text-foreground"
										>{row.person.lastName}</span
									>
								</div>
								<BarTrack
									layout={tracks.layout(row.person.id, visibleDays, policy)}
									personLabel="{row.person.rank} {row.person.lastName}, {row.person.firstName}"
									size="compact"
									commitments={commitmentsOf(commitments, row.person.id)}
									onOpenEntry={onOpenEntry && ((entry, anchor) => onOpenEntry(row.person, entry, anchor))}
									onOpenOverflow={onOpenOverflow &&
										((entryIds, anchor) => onOpenOverflow(row.person, entryIds, anchor))}
								/>
							</div>
						{/if}
					</div>
				{/each}
			</div>
		</div>
	</div>
</div>
