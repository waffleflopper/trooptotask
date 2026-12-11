<script lang="ts" module>
	export interface StripDay {
		key: string;
		weekday: string;
		date: number;
		today: boolean;
		weekend: boolean;
		closure: string | null;
	}
</script>

<script lang="ts">
	import type { BarLane, BarLayout } from './bar-layout';
	import StatusBar from './status-bar.svelte';

	type Props =
		| { size?: 'compact'; days: number; layout: BarLayout | null }
		| { size: 'regular'; columns: readonly StripDay[]; layout: BarLayout };

	let props: Props = $props();

	const ROWS: Record<BarLane, string> = { full: '1 / 3', top: '1 / 2', bottom: '2 / 3' };
	const NO_LABEL = { kind: 'none' } as const;

	function columns(item: { start: number; end: number }) {
		return `${item.start + 1} / ${item.end + 2}`;
	}
</script>

{#if props.size === 'regular'}
	{@const days = props.columns.length}
	{@const hasClosure = props.columns.some((day) => day.closure)}
	<div data-slot="availability-strip" aria-hidden="true" class="flex flex-col gap-1.5">
		<div class="grid grid-cols-[repeat(var(--days),minmax(0,1fr))] gap-x-0.75" style:--days={days}>
			{#each props.columns as day (day.key)}
				<div
					class={[
						'flex min-w-0 flex-col gap-0.5 border-t-3 px-1.5 pt-2 pb-1',
						day.today ? 'border-accent' : 'border-border'
					]}
				>
					<span class={['eyebrow', day.today ? 'font-semibold text-accent-text' : 'font-medium text-muted-foreground']}>
						{day.today ? 'Today' : day.weekday}
					</span>
					<span
						class={[
							'font-heading text-xl leading-6 font-bold',
							day.weekend ? 'text-muted-foreground/60' : 'text-foreground'
						]}
					>
						{day.date}
					</span>
					{#if hasClosure}
						<span class="truncate font-mono text-xs leading-3 font-medium tracking-wider text-muted-foreground">
							{day.closure ?? ''}
						</span>
					{/if}
				</div>
			{/each}
		</div>
		<div
			class="grid h-6.5 grid-cols-[repeat(var(--days),minmax(0,1fr))] grid-rows-2 gap-x-0.75 gap-y-px"
			style:--days={days}
		>
			{#each props.layout.bars as bar (bar.entry.id)}
				<StatusBar
					class="col-(--bar-col) row-(--bar-row) h-full w-full"
					title={bar.description}
					status={bar.status}
					label={bar.label}
					size={bar.lane === 'full' ? 'regular' : 'lane'}
					continuesBefore={bar.continuesBefore}
					continuesAfter={bar.continuesAfter}
					style="--bar-col: {columns(bar)}; --bar-row: {ROWS[bar.lane]}"
				/>
			{/each}
			{#each props.layout.overflows as overflow (overflow.spans[0].entry.id)}
				<span
					class="col-(--bar-col) row-(--bar-row) flex min-w-0 items-center overflow-clip rounded-md border border-dashed border-muted-foreground/60 bg-muted px-1 font-mono text-xs leading-none font-semibold text-muted-foreground"
					title={overflow.description}
					style:--bar-col={columns(overflow)}
					style:--bar-row={ROWS.bottom}
				>
					+{overflow.spans.length}
				</span>
			{/each}
			{#each props.columns as day, index (day.key)}
				{#if day.closure}
					<span
						class="pointer-events-none z-10 col-(--bar-col) row-(--bar-row) rounded-md border border-dashed border-background/70 outline-1 outline-dashed outline-foreground/60"
						style:--bar-col={index + 1}
						style:--bar-row="1 / 3"
					></span>
				{/if}
			{/each}
		</div>
	</div>
{:else}
	<span
		data-slot="availability-strip"
		aria-hidden="true"
		class="day-boxes relative isolate ml-auto grid h-5 w-[calc(var(--days)*1.625rem)] shrink-0 grid-cols-[repeat(var(--days),minmax(0,1fr))] grid-rows-2 gap-px"
		style:--days={props.days}
	>
		{#if props.layout}
			{#each props.layout.bars as bar (bar.entry.id)}
				<StatusBar
					class="col-(--bar-col) row-(--bar-row) mx-px h-full w-full"
					title={bar.description}
					status={bar.status}
					label={NO_LABEL}
					size="compact"
					continuesBefore={bar.continuesBefore}
					continuesAfter={bar.continuesAfter}
					style="--bar-col: {columns(bar)}; --bar-row: {ROWS[bar.lane]}"
				/>
			{/each}
			{#each props.layout.overflows as overflow (overflow.spans[0].entry.id)}
				<span
					class="col-(--bar-col) row-(--bar-row) mx-px flex min-w-0 items-center overflow-clip rounded-md border border-dashed border-muted-foreground/60 bg-muted px-1 font-mono text-xs leading-none font-semibold text-muted-foreground"
					title={overflow.description}
					style:--bar-col={columns(overflow)}
					style:--bar-row={ROWS.bottom}
				>
					+{overflow.spans.length}
				</span>
			{/each}
		{/if}
	</span>
{/if}

<style>
	.day-boxes::before,
	.day-boxes::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		mask-repeat: repeat-x;
		mask-size: calc((100% + 1px) / var(--days)) 100%;
	}
	.day-boxes::before {
		background: var(--color-border);
		mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 26 20' preserveAspectRatio='none'%3E%3Crect x='1' width='23' height='20' rx='3'/%3E%3C/svg%3E");
	}
	.day-boxes::after {
		background: var(--color-card);
		mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 26 20' preserveAspectRatio='none'%3E%3Crect x='2' y='1' width='21' height='18' rx='2'/%3E%3C/svg%3E");
	}
</style>
