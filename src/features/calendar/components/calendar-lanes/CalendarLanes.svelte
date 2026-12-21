<script lang="ts">
	import type { CalendarDateHeaderState } from '$features/calendar/utils/calendarRenderState';
	import type { CalendarLane } from '$features/calendar/utils/calendarLanes';
	import { CalendarDayCell, dayTone } from '$lib/components/ui/calendar-grid';

	interface Props {
		lanes: readonly CalendarLane[];
		headerCells: readonly CalendarDateHeaderState[];
		/** Month and Week: under 640px wide the name column has no room for a lane's summary. */
		hideDetailOnPhone?: boolean;
	}

	let { lanes, headerCells, hideDetailOnPhone = false }: Props = $props();

	const uid = $props.id();
</script>

<div class="[--calendar-lane-height:calc(var(--spacing)*6.5)] max-sm:[--calendar-lane-height:calc(var(--spacing)*6)]">
	{#each lanes as lane, laneIndex (lane.key)}
		{@const labelId = `${uid}-lane-${laneIndex}-label`}
		{@const summaryId = `${uid}-lane-${laneIndex}-summary`}
		<div
			role="group"
			aria-labelledby={labelId}
			aria-describedby={summaryId}
			data-lane-kind={lane.kind}
			style:--lane-height={lane.rows && lane.rows > 1
				? `calc(var(--calendar-lane-height) * ${lane.rows} - var(--spacing) * 2)`
				: undefined}
			class="relative grid h-[var(--lane-height,var(--calendar-lane-height))] w-full min-w-[calc(var(--calendar-personnel-column-width)+(var(--calendar-cell-width)*var(--dates-count)))] grid-cols-[var(--calendar-personnel-column-width)_repeat(var(--dates-count),minmax(var(--calendar-cell-width),1fr))]"
		>
			<div
				class="sticky left-0 z-3 flex min-w-0 items-center gap-2 border-r border-b bg-card px-3 eyebrow font-semibold sm:px-4"
			>
				{#if lane.color}
					<span class="size-2 shrink-0 rounded-sm bg-(--lane-color)" style:--lane-color={lane.color} aria-hidden="true"
					></span>
				{/if}
				<span id={labelId} class={['min-w-0 truncate text-foreground', lane.detailHref && 'shrink-0']}
					>{lane.label}</span
				>
				{#if lane.detail && lane.detailHref}
					<a
						href={lane.detailHref}
						class="ml-auto min-w-0 truncate font-body text-xs font-medium tracking-normal text-foreground normal-case underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
						>{lane.detail}</a
					>
				{:else if lane.detail}
					<span class={['ml-auto shrink-0 tracking-normal normal-case', hideDetailOnPhone && 'max-sm:hidden']}
						>{lane.detail}</span
					>
				{/if}
				<span id={summaryId} class="sr-only">{lane.summary}</span>
			</div>
			{#each headerCells as header, index (header.dateKey)}
				<CalendarDayCell tone={dayTone(header)}>
					{#if lane.track.shape === 'day'}
						<lane.track.Day value={lane.track.days[index]} />
					{/if}
				</CalendarDayCell>
			{/each}
			{#if lane.track.shape === 'span'}
				{#each lane.track.segments as segment, segmentIndex (segmentIndex)}
					<div
						class="absolute inset-0 z-1 col-(--segment-columns) row-start-1 min-w-0"
						style:--segment-columns={`${segment.start + 2} / ${segment.end + 3}`}
					>
						<lane.track.Segment value={segment.value} />
					</div>
				{/each}
			{/if}
			{#if lane.track.shape === 'status'}
				<div class="absolute inset-y-0 right-0 left-(--calendar-personnel-column-width) z-1 min-w-0">
					<div class="sticky left-(--calendar-personnel-column-width) flex h-full w-max max-w-full items-center">
						<lane.track.Status value={lane.track.value} />
					</div>
				</div>
			{/if}
		</div>
	{/each}
</div>
