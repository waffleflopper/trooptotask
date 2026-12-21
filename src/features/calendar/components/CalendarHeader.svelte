<script lang="ts">
	import type { CalendarDateHeaderState } from '$features/calendar/utils/calendarRenderState';
	import type { CalendarLane } from '$features/calendar/utils/calendarLanes';
	import { CalendarDayCell, dayTone } from '$lib/components/ui/calendar-grid';
	import CalendarLanes from './calendar-lanes/CalendarLanes.svelte';
	import { pageFirst } from '$lib/components/ui/virtual-list';
	import SuspenseLaneCell, { type SuspenseLaneDay } from './projection/SuspenseLaneCell.svelte';

	interface Props {
		headerCells: readonly CalendarDateHeaderState[];
		lanes?: readonly CalendarLane[];
		suspenses?: readonly SuspenseLaneDay[];
		onDateClick?: (date: Date) => void;
		scrollLeft?: number;
		scrollbarWidth?: number;
	}

	let { headerCells, lanes = [], suspenses, onDateClick, scrollLeft = 0, scrollbarWidth = 0 }: Props = $props();

	let dateHeadersEl: HTMLDivElement;

	$effect(() => {
		if (dateHeadersEl && dateHeadersEl.scrollLeft !== scrollLeft) {
			dateHeadersEl.scrollLeft = scrollLeft;
		}
	});

	// The browser does not count a lane button behind the stuck date row as hidden, so keyboard focus would stay there.
	function revealFocusedLane({ currentTarget, target }: FocusEvent & { currentTarget: HTMLDivElement }) {
		if (!(target instanceof HTMLElement) || !target.matches('[data-lane-kind] :focus-visible')) return;
		const dateRow = currentTarget.firstElementChild;
		const covered = (dateRow?.getBoundingClientRect().bottom ?? 0) - target.getBoundingClientRect().top;
		if (covered > 0) currentTarget.scrollTop -= covered;
	}
</script>

<!-- A phone on its side is too short for every lane: the header keeps 124px free for people and scrolls its lanes
     under the date row, never shrinking below the date row and the tallest lane. On an iPhone that cuts a lane partway,
     which shows there are more. -->
<div
	class="sticky top-0 z-10 bg-card short-coarse:flex short-coarse:max-h-[max(6.125rem,calc(100%-7.75rem))] short-coarse:flex-col"
>
	<div
		class="overflow-hidden pr-(--scrollbar-width) short-coarse:overflow-y-auto short-coarse:data-page-first:overflow-y-hidden"
		bind:this={dateHeadersEl}
		onfocusin={revealFocusedLane}
		style:--scrollbar-width="{scrollbarWidth}px"
		{@attach pageFirst}
	>
		<div
			class="short-coarse:sticky short-coarse:top-0 short-coarse:z-4 short-coarse:bg-card grid w-full min-w-[calc(var(--calendar-personnel-column-width)+(var(--calendar-cell-width)*var(--dates-count)))] grid-cols-[var(--calendar-personnel-column-width)_repeat(var(--dates-count),minmax(var(--calendar-cell-width),1fr))]"
		>
			<div
				class="sticky left-0 z-3 flex items-center border-r border-b bg-muted px-3 py-2 eyebrow font-semibold sm:px-4 sm:py-3"
			>
				Personnel
			</div>
			{#each headerCells as header, index (header.dateKey)}
				{@const suspense = suspenses?.[index]}
				<div class="relative grid min-w-0">
					<CalendarDayCell
						tone={dayTone(header)}
						mark={header.today ? 'today' : 'none'}
						weekday={header.dayName}
						day={header.dayOfMonth}
						class="overflow-hidden max-sm:min-h-11 max-sm:min-w-[var(--calendar-cell-width)]"
						aria-label={header.dateLabel}
						title={header.title}
						onclick={() => onDateClick?.(header.date)}
					/>
					{#if suspense && suspense.markers.length > 0}
						<SuspenseLaneCell value={suspense} class="absolute top-0 right-0 z-1 size-3 rounded-sm" />
					{/if}
				</div>
			{/each}
		</div>
		<CalendarLanes {lanes} {headerCells} hideDetailOnPhone />
	</div>
</div>
