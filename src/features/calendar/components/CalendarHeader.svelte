<script lang="ts">
	import type { CalendarDateHeaderState } from '$features/calendar/utils/calendarRenderState';
	import type { CalendarLane } from '$features/calendar/utils/calendarLanes';
	import { CalendarDayCell, dayTone } from '$lib/components/ui/calendar-grid';
	import CalendarLanes from './calendar-lanes/CalendarLanes.svelte';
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
</script>

<div class="sticky top-0 z-10 bg-card">
	<div class="overflow-hidden" bind:this={dateHeadersEl} style:padding-right={`${scrollbarWidth}px`}>
		<div
			class="grid w-full min-w-[calc(var(--calendar-personnel-column-width)+(var(--calendar-cell-width)*var(--dates-count)))] grid-cols-[var(--calendar-personnel-column-width)_repeat(var(--dates-count),minmax(var(--calendar-cell-width),1fr))]"
		>
			<div
				class="sticky left-0 z-[3] flex items-center border-r border-b bg-muted px-3 py-2 font-mono text-xs font-semibold tracking-widest text-muted-foreground uppercase sm:px-4 sm:py-3"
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
						<SuspenseLaneCell value={suspense} class="absolute top-0 right-0 z-[1] size-3 rounded-sm" />
					{/if}
				</div>
			{/each}
		</div>
		<CalendarLanes {lanes} {headerCells} />
	</div>
</div>
