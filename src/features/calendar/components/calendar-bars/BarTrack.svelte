<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { AvailabilityEntry } from '$features/calendar/contracts';
	import {
		StatusBar,
		oneDayLabel,
		type BarLane,
		type MarkedDay,
		type TrackPiece
	} from '$lib/components/patterns/calendar-bars';
	import type { CalendarBar, CalendarBarLayout } from '$features/calendar/utils/calendarBars';
	import type { CommitmentSegment } from '$features/calendar/projection/projectionCommitments';
	import CommitmentRun from '../projection/CommitmentRun.svelte';

	interface Props {
		layout: CalendarBarLayout;
		personLabel: string;
		size: 'month' | 'compact';
		/** Month on a phone shows each bar's One-day label. Off when the viewer chose Show Status Text. */
		phoneCodes?: boolean;
		selectedEntryId?: string | null;
		selection?: { start: number; end: number } | null;
		onPressEdge?: (event: PointerEvent, bar: CalendarBar, edge: 'start' | 'end') => void;
		onOpenEntry?: (entry: AvailabilityEntry, anchor: HTMLElement) => void;
		onOpenOverflow?: (entryIds: readonly string[], anchor: HTMLElement) => void;
		markers?: readonly MarkedDay[];
		marker?: Snippet<[number]>;
		commitments?: readonly CommitmentSegment[];
	}

	let {
		layout,
		personLabel,
		size,
		phoneCodes = false,
		selectedEntryId = null,
		selection = null,
		onPressEdge,
		onOpenEntry,
		onOpenOverflow,
		markers = [],
		marker,
		commitments = []
	}: Props = $props();

	const EDGES = ['start', 'end'] as const;
	const NO_LABEL = { kind: 'none' } as const;

	const ROWS: Record<BarLane, string> = {
		full: 'row-start-2 row-end-5',
		top: 'row-start-2 row-end-3',
		bottom: 'row-start-4 row-end-5'
	};

	function columns(item: { start: number; end: number }) {
		return `${item.start + 1} / ${item.end + 2}`;
	}

	function piecesOf(item: { start: number; end: number; pieces?: readonly TrackPiece[] }): readonly TrackPiece[] {
		return item.pieces ?? [{ start: item.start, end: item.end, yieldsEnd: false }];
	}

	// A grid item's percentage margin resolves against its own area, so this is three quarters of one day.
	function yieldedEnd(piece: TrackPiece) {
		return piece.yieldsEnd ? `calc(75% / ${piece.end - piece.start + 1} + 1px)` : undefined;
	}

	function barSize(bar: CalendarBar) {
		if (size === 'compact') return 'compact';
		return bar.lane === 'full' ? 'regular' : 'lane';
	}
</script>

<div
	data-slot="bar-track"
	class={[
		'pointer-events-none absolute inset-x-0 z-1 grid grid-cols-[repeat(var(--dates-count),minmax(0,1fr))]',
		'col-start-2 -col-end-1 row-start-1 row-end-2',
		size === 'month'
			? 'inset-y-0 my-auto h-11 grid-rows-[3px_1fr_2px_1fr_6px]'
			: 'inset-y-0 grid-rows-[6px_1fr_1px_1fr_5px]'
	]}
>
	{#each layout.bars as bar (bar.entry.id)}
		{@const name = `${personLabel}, ${bar.description}`}
		{@const selected = bar.entry.id === selectedEntryId}
		{@const pieces = piecesOf(bar)}
		{#each pieces as piece, at (at)}
			{@const first = at === 0}
			<button
				type="button"
				class={[
					'pointer-events-auto relative mx-px mr-[var(--yield-end,1px)] col-(--bar-columns) flex min-w-0 cursor-pointer rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:outline-none',
					ROWS[bar.lane],
					selected && 'ring-2 ring-foreground ring-offset-1'
				]}
				style:--bar-columns={columns(piece)}
				style:--yield-end={yieldedEnd(piece)}
				tabindex={first ? undefined : -1}
				aria-hidden={first ? undefined : 'true'}
				aria-label={first ? name : undefined}
				aria-haspopup={first ? 'dialog' : undefined}
				aria-expanded={first ? selected : undefined}
				data-entry-id={first ? bar.entry.id : undefined}
				onclick={(event) => onOpenEntry?.(bar.entry, event.currentTarget)}
			>
				<StatusBar
					class="h-full w-full"
					title={name}
					status={bar.status}
					label={first ? bar.label : NO_LABEL}
					size={barSize(bar)}
					phoneCode={first && size === 'month' && phoneCodes ? oneDayLabel(bar.status) : undefined}
					continuesBefore={first && bar.continuesBefore}
					continuesAfter={at === pieces.length - 1 && bar.continuesAfter}
				/>
			</button>
		{/each}
		{#if onPressEdge && selected && !bar.entry.id.startsWith('temp-')}
			{#each EDGES as edge (edge)}
				{@const piece = edge === 'start' ? pieces[0] : pieces[pieces.length - 1]}
				{#if !(edge === 'start' ? bar.continuesBefore : bar.continuesAfter)}
					<span
						aria-hidden="true"
						data-edge={edge}
						class={[
							'pointer-events-auto z-1 mx-px mr-[var(--yield-end,1px)] col-(--bar-columns) flex w-2 cursor-ew-resize items-center justify-center',
							ROWS[bar.lane],
							edge === 'start' ? 'justify-self-start' : 'justify-self-end'
						]}
						style:--bar-columns={columns(piece)}
						style:--yield-end={yieldedEnd(piece)}
						onpointerdown={(event) => onPressEdge(event, bar, edge)}
					>
						<span class="h-3/5 w-0.5 rounded-full bg-(--handle-color)" style:--handle-color={bar.status.textColor}
						></span>
					</span>
				{/if}
			{/each}
		{/if}
	{/each}
	{#each layout.overflows as overflow (overflow.spans[0].entry.id)}
		{@const name = `${personLabel}, ${overflow.description}`}
		{#each piecesOf(overflow) as piece, at (piece.start)}
			{@const first = at === 0}
			<button
				type="button"
				class={[
					'pointer-events-auto mx-px mr-[var(--yield-end,1px)] col-(--bar-columns) flex min-w-0 cursor-pointer items-center overflow-clip rounded-md border border-dashed border-muted-foreground/60 bg-muted px-1 font-mono text-xs leading-none font-semibold text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
					ROWS.bottom
				]}
				style:--bar-columns={columns(piece)}
				style:--yield-end={yieldedEnd(piece)}
				tabindex={first ? undefined : -1}
				aria-hidden={first ? undefined : 'true'}
				aria-label={first ? name : undefined}
				aria-haspopup={first ? 'dialog' : undefined}
				onclick={(event) =>
					onOpenOverflow?.(
						overflow.spans.map((span) => span.entry.id),
						event.currentTarget
					)}
			>
				<span class="w-full" title={name}>+{overflow.spans.length}</span>
			</button>
		{/each}
	{/each}
	{#if marker}
		{#each markers as { day, shared } (day)}
			<div
				class={[
					'col-(--bar-columns) ml-(--marker-shift) flex min-w-0 items-center justify-end gap-px px-px',
					ROWS.bottom
				]}
				style:--bar-columns={columns({ start: day, end: day })}
				style:--marker-shift={shared ? '25%' : undefined}
			>
				{@render marker(day)}
			</div>
		{/each}
	{/if}
	{#each commitments as segment (`${segment.start}:${segment.kind}`)}
		<div
			class="pointer-events-auto relative z-1 col-(--bar-columns) row-start-5 row-end-6 mx-px min-w-0"
			style:--bar-columns={columns(segment)}
		>
			<CommitmentRun {segment} />
		</div>
	{/each}
	{#if selection}
		{@const days = selection.end - selection.start + 1}
		<div
			data-slot="calendar-selection"
			class={[
				'z-2 mx-px col-(--bar-columns) flex items-center overflow-clip rounded-md border border-dashed border-ring bg-card px-1.5 eyebrow font-semibold whitespace-nowrap text-foreground',
				ROWS.full
			]}
			style:--bar-columns={columns(selection)}
		>
			{days}
			{days === 1 ? 'day' : 'days'}
		</div>
	{/if}
</div>
