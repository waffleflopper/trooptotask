<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$lib/components/ui/button';
	import {
		formatForecastHeadline,
		forecastDayLabel,
		longDay,
		type ForecastColumn,
		type StrengthBand
	} from '../read-model/strengthBand';

	interface Props {
		band: StrengthBand;
		today: string;
		calendarHref: string;
		onOpenCalendar?: () => void;
		lanes?: Snippet;
		laneLegend?: Snippet;
	}

	let { band, today, calendarHref, onOpenCalendar, lanes, laneLegend }: Props = $props();

	const BAR_HEIGHT = 131;

	const headline = $derived(formatForecastHeadline(band.headline, today));
	// Under 640px, all 14 days fit without sliding from 20rem up while every count has at most three digits. From 1,000 the chart keeps
	// its full width and slides sideways, so every count stays exact.
	const fits = $derived(band.forecast.every((column) => column.available < 1000));
	const labels = $derived(band.forecast.map((column) => forecastDayLabel(column.date).replace(' ', '\n')));
	const flaggedRuns = $derived.by(() => {
		const runs: { start: number; span: number }[] = [];
		band.forecast.forEach((column, index) => {
			if (!column.belowFloor) return;
			const last = runs.at(-1);
			if (last && last.start + last.span === index + 1) last.span++;
			else runs.push({ start: index + 1, span: 1 });
		});
		return runs;
	});
	function describeDay(column: ForecastColumn): string {
		const day = column.isToday ? `Today, ${longDay(column.date)}` : longDay(column.date);
		const duty = column.isDutyDay ? 'Duty day.' : `Not a duty day: ${column.offDutyLabel}.`;
		const out = column.byStatus.map((entry) => `${band.statusById.get(entry.statusTypeId)?.name} ${entry.count}`);
		return [
			`${day}: ${column.available} of ${column.assigned} available.`,
			duty,
			column.belowFloor && 'Below the floor.',
			out.length > 0 && `Out: ${out.join(', ')}.`
		]
			.filter(Boolean)
			.join(' ');
	}
	const floorOffset = $derived(Math.round(BAR_HEIGHT * (1 - Math.min(band.floorPercent, 100) / 100)));

	let scroller = $state<HTMLDivElement>();
	let chart = $state<HTMLDivElement>();
	let moreDays = $state(false);
	function measure() {
		if (scroller) moreDays = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1;
	}
	$effect(() => {
		if (!scroller || !chart) return;
		// The chart changes width on its own when a count crosses 1,000.
		const observer = new ResizeObserver(measure);
		observer.observe(scroller);
		observer.observe(chart);
		return () => observer.disconnect();
	});
</script>

<div class="grid grid-cols-[minmax(0,1fr)] gap-4.5">
	<div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
		<p class="font-heading text-3xl leading-7 font-bold">{headline}</p>
		<Button variant="link" size="none" href={calendarHref} onclick={onOpenCalendar}>Open calendar</Button>
	</div>

	<div class="relative">
		<div bind:this={scroller} class="overflow-x-auto" onscroll={measure}>
			<div
				bind:this={chart}
				class="group/forecast grid min-w-120 gap-2 [--forecast-gap:calc(var(--spacing)*1.5)] max-sm:data-fit:min-w-80 max-sm:data-fit:[--forecast-gap:calc(var(--spacing)*0.5)]"
				data-fit={fits || undefined}
			>
				<div
					class="grid grid-cols-14 grid-rows-(--forecast-rows) gap-x-(--forecast-gap)"
					style:--forecast-rows="auto {BAR_HEIGHT}px auto"
				>
					{#each flaggedRuns as run (run.start)}
						<div
							class="col-(--column) row-span-3 row-start-1 rounded-t-md bg-accent/12"
							style:--column="{run.start} / span {run.span}"
							aria-hidden="true"
						></div>
					{/each}
					{#each band.forecast as column, index (column.date)}
						{@const tone = column.belowFloor ? 'flagged' : column.isToday ? 'today' : column.isDutyDay ? 'duty' : 'off'}
						{#if tone === 'today'}
							<div
								class="col-(--column) row-span-2 row-start-1 rounded-t-md bg-muted"
								style:--column={index + 1}
								aria-hidden="true"
							></div>
						{/if}
						<span
							role="img"
							aria-label={describeDay(column)}
							class={[
								'relative col-(--column) row-start-1 pt-2 pb-1.5 text-center font-heading text-xl leading-5 group-data-fit/forecast:max-sm:text-sm',
								tone === 'flagged' && 'font-extrabold text-accent-text',
								tone === 'today' && 'font-extrabold text-foreground',
								tone === 'duty' && 'font-bold text-secondary-foreground',
								tone === 'off' && 'font-bold text-muted-foreground'
							]}
							style:--column={index + 1}
						>
							<span aria-hidden="true">{column.available}</span>
						</span>
						<span
							class="relative col-(--column) row-start-2 mx-1.5 flex flex-col gap-px group-data-fit/forecast:max-sm:mx-0.5"
							style:--column={index + 1}
							aria-hidden="true"
						>
							{#each column.byStatus as entry (entry.statusTypeId)}
								<span
									class={['flex-(--share) rounded-sm bg-(--swatch)', !column.isDutyDay && 'opacity-50']}
									style:--share="{entry.count} 1 0"
									style:--swatch={band.statusById.get(entry.statusTypeId)?.color}
								></span>
							{/each}
							{#if column.available > 0}
								<span
									class={[
										'flex-(--share) rounded-sm',
										column.isToday
											? 'bg-foreground'
											: column.isDutyDay
												? 'bg-muted-foreground/45'
												: 'bg-muted-foreground/20'
									]}
									style:--share="{column.available} 1 0"
								></span>
							{/if}
						</span>
						<span
							class={[
								'relative col-(--column) row-start-3 pt-2 pb-1 text-center font-mono text-xs leading-3.5 group-data-fit/forecast:max-sm:whitespace-pre-line',
								tone === 'flagged'
									? 'font-semibold text-accent-text'
									: tone === 'today'
										? 'font-semibold text-foreground'
										: 'text-muted-foreground'
							]}
							style:--column={index + 1}
							aria-hidden="true"
						>
							{labels[index]}
						</span>
					{/each}
					<div class="relative col-span-full row-start-2 self-end border-b border-foreground" aria-hidden="true"></div>
					<div
						class="pointer-events-none relative col-span-full row-start-2 mt-(--floor-offset) self-start border-t border-dashed border-foreground"
						style:--floor-offset="{floorOffset}px"
						aria-hidden="true"
					></div>
				</div>
				{@render lanes?.()}
			</div>
		</div>
		{#if moreDays}
			<div
				class="pointer-events-none absolute inset-y-0 right-0 w-12 bg-linear-to-l from-background"
				aria-hidden="true"
			></div>
		{/if}
	</div>

	<ul class="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs leading-3.5 text-muted-foreground">
		{#each band.legend as statusType (statusType.id)}
			<li class="flex items-center gap-1.25">
				<span class="size-2 rounded-sm bg-(--swatch)" style:--swatch={statusType.color} aria-hidden="true"></span>
				{statusType.name}
			</li>
		{/each}
		<li class="flex items-center gap-1.25">
			<span class="w-3.5 border-t border-dashed border-foreground" aria-hidden="true"></span>
			{band.floorPercent}% floor
		</li>
		{@render laneLegend?.()}
	</ul>
</div>
