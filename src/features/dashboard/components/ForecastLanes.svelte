<script lang="ts">
	import { MarkerListPopover } from '$features/calendar';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import type { DashboardPageUpdates } from '../dashboardPageUpdates';
	import {
		LANE_ROWS,
		type DashboardForecastLaneView,
		type ForecastLaneMark,
		type PlacedLaneMark
	} from '../sections/forecastLanes';

	let {
		days,
		lanes,
		updates
	}: { days: readonly string[]; lanes: readonly DashboardForecastLaneView[]; updates: DashboardPageUpdates } = $props();

	const ROW = 22;
	const GAP = 4;
	const HEIGHT = LANE_ROWS * ROW + (LANE_ROWS - 1) * GAP;
	const LANE_HEIGHT = `${HEIGHT + 9}px`;
	const LANE_ROW = `${ROW}px`;
	const LANE_ROW_TEMPLATE = `repeat(${LANE_ROWS}, ${ROW}px)`;
	const focus = 'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

	function titleBeside(mark: PlacedLaneMark): boolean {
		return mark.kind === 'span' && mark.span < 3 && mark.room > 0 && mark.more.length === 0;
	}

	function counted(lane: DashboardForecastLaneView, kind: ForecastLaneMark['kind'], count: number, more = false) {
		const entry = lane.legend.find((legend) => legend.kind === kind);
		const noun = entry && (count === 1 ? entry.label : entry.plural);
		return [count, more && 'more', noun].filter(Boolean).join(' ');
	}

	function listed(mark: PlacedLaneMark) {
		return [mark, ...mark.more].map(({ id, title, detail, href }) => ({ key: id, title, detail, href }));
	}

	const titles = (marks: readonly ForecastLaneMark[]) => marks.map((mark) => mark.title).join(', ');
</script>

{#snippet more(lane: DashboardForecastLaneView, mark: PlacedLaneMark)}
	<MarkerListPopover
		label={`${counted(lane, mark.kind, mark.more.length, true)}: ${titles(mark.more)}`}
		heading={counted(lane, mark.kind, mark.more.length + 1)}
		items={listed(mark)}
		class="shrink-0"
	>
		+{mark.more.length}
	</MarkerListPopover>
{/snippet}

{#each lanes as lane (lane.id)}
	<div
		class="h-(--lane-height) border-t border-border pt-2"
		style:--lane-height={LANE_HEIGHT}
		data-forecast-lane={lane.id}
	>
		{#if lane.read.state === 'ready' && lane.read.marks.length > 0}
			<ul
				class="grid grid-cols-(--lane-columns) grid-rows-(--lane-rows) gap-x-(--forecast-gap) gap-y-1"
				style:--lane-columns="repeat({days.length}, minmax(0, 1fr))"
				style:--lane-rows={LANE_ROW_TEMPLATE}
				aria-label={lane.label}
			>
				{#each lane.read.marks as mark (mark.id)}
					{@const beside = titleBeside(mark)}
					{@const columns = mark.span + (beside ? mark.room : 0)}
					<li
						class="col-(--mark-column) row-(--mark-row) flex min-w-0 gap-1"
						style:--mark-column="{mark.column} / span {columns}"
						style:--mark-row={mark.row}
					>
						{#if mark.kind === 'span' && mark.span === 1 && mark.more.length > 0}
							<MarkerListPopover
								label={`${counted(lane, mark.kind, mark.more.length + 1)}: ${titles([mark, ...mark.more])}`}
								heading={counted(lane, mark.kind, mark.more.length + 1)}
								items={listed(mark)}
								class="w-full justify-center"
							>
								{mark.more.length + 1}
							</MarkerListPopover>
						{:else if mark.kind === 'span'}
							<a
								href={mark.href}
								aria-label={mark.label}
								title={mark.label}
								class="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md text-sm leading-5.5 no-underline {focus}"
							>
								<span
									aria-hidden="true"
									class={[
										'block h-full w-(--mark-width) shrink-0 truncate rounded-md px-2 group-data-fit/forecast:max-sm:px-1',
										mark.emphasis === 'strong' && 'bg-foreground font-semibold text-background',
										mark.emphasis === 'quiet' && 'border border-border bg-muted text-muted-foreground italic',
										mark.emphasis === 'cancelled' &&
											'border border-dashed border-border text-muted-foreground line-through'
									]}
									style:--mark-width="calc((100% + var(--forecast-gap)) * {mark.span / columns} - var(--forecast-gap))"
								>
									{beside ? '' : mark.title}
								</span>
								{#if beside}
									<span
										aria-hidden="true"
										class={[
											'min-w-0 truncate',
											mark.emphasis === 'cancelled' ? 'text-muted-foreground line-through' : 'text-foreground'
										]}
									>
										{mark.title}
									</span>
								{/if}
							</a>
							{#if mark.more.length > 0}
								{@render more(lane, mark)}
							{/if}
						{:else}
							<a
								href={mark.href}
								aria-label={mark.label}
								title={mark.label}
								class={[
									'flex h-full min-w-0 flex-1 items-center justify-center rounded-md',
									focus,
									mark.more.length > 0 && 'max-sm:hidden'
								]}
							>
								<span class="size-2.5 shrink-0 rotate-45 bg-foreground" aria-hidden="true"></span>
							</a>
							{#if mark.more.length > 0}
								<!-- One button at every width, so its open list and the focus in it outlast a turn of the phone. -->
								<MarkerListPopover
									label={`${counted(lane, mark.kind, mark.more.length + 1)}: ${titles([mark, ...mark.more])}`}
									heading={counted(lane, mark.kind, mark.more.length + 1)}
									items={listed(mark)}
									class="flex shrink-0 items-center justify-center gap-1 max-sm:w-full"
								>
									<span class="size-2 shrink-0 rotate-45 bg-foreground sm:hidden" aria-hidden="true"></span>
									<span class="sm:hidden">{mark.more.length + 1}</span>
									<span class="max-sm:hidden">+{mark.more.length}</span>
								</MarkerListPopover>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		{:else if lane.read.state === 'ready'}
			<p class="text-sm leading-5.5 text-muted-foreground">{lane.empty}</p>
		{:else if lane.read.state === 'pending'}
			<div class="grid auto-rows-(--lane-row) gap-y-1" style:--lane-row={LANE_ROW} aria-busy="true">
				<Skeleton class="h-full w-9/20" aria-hidden="true" />
				<Skeleton class="ml-auto h-full w-3/10" aria-hidden="true" />
				<Skeleton class="mx-auto h-full w-1/2" aria-hidden="true" />
				<span class="sr-only">Loading {lane.label.toLowerCase()}</span>
			</div>
		{:else}
			{@const retry = lane.read.retry}
			<p class="flex flex-wrap items-center gap-x-2 text-sm leading-5.5 text-destructive-text">
				{lane.label} could not load.
				<Button variant="link" size="none" onclick={() => retry(updates)}>Try again</Button>
			</p>
		{/if}
	</div>
{/each}
