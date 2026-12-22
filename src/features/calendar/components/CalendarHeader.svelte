<script lang="ts">
	import type { CalendarDateHeaderState } from '$features/calendar/utils/calendarRenderState';
	import type { CalendarLane } from '$features/calendar/utils/calendarLanes';
	import { CalendarDayCell, dayTone } from '$lib/components/ui/calendar-grid';
	import CalendarLanes from './calendar-lanes/CalendarLanes.svelte';
	import { pageFirst } from '$lib/components/ui/virtual-list';
	import SuspenseLaneCell, { type SuspenseLaneDay } from './projection/SuspenseLaneCell.svelte';
	import { laneCap } from '$features/calendar/utils/laneCap';
	import { IsShortTouch } from '$lib/hooks/is-mobile.svelte';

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

	// A phone on its side keeps the date row and a lane and a half; the strip scrolls to the rest. 6.25rem is 100px at the
	// default text size, and the cut is moved off a lane's edge so a lane is always cut through, never between two.
	const CAP_REM = 6.25;
	const EDGE_MARGIN_REM = 0.4;
	const shortTouch = new IsShortTouch();
	let cap = $state<number | null>(null);

	function measureCap() {
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
		const origin = dateHeadersEl.getBoundingClientRect().top - dateHeadersEl.scrollTop;
		const edges = [...dateHeadersEl.querySelectorAll('[data-lane-kind]')].map((lane) => {
			const box = lane.getBoundingClientRect();
			return { top: box.top - origin, bottom: box.bottom - origin };
		});
		cap = laneCap(CAP_REM * rem, dateHeadersEl.scrollHeight, edges, EDGE_MARGIN_REM * rem);
	}

	$effect(() => {
		void lanes;
		if (!dateHeadersEl || !shortTouch.current) {
			cap = null;
			return;
		}
		const observer = new ResizeObserver(measureCap);
		for (const part of dateHeadersEl.children) observer.observe(part);
		return () => observer.disconnect();
	});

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

<!-- A phone on its side is too short for every lane: the strip of lanes scrolls under the date row, cut at about 100px so a
     lane shows partway and there is clearly more. An upright phone with its keyboard open keeps 124px free for people. -->
<div
	class="sticky top-0 z-10 bg-card short-coarse:flex short-coarse:max-h-(--lane-cap,max(6.125rem,calc(100%-7.75rem))) short-coarse:flex-col"
	style:--lane-cap={cap === null ? undefined : `${cap}px`}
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
				class="sticky left-0 z-3 flex items-center border-r border-b bg-muted px-3 py-2 eyebrow font-semibold sm:px-4 sm:py-3 short-touch:py-0"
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
						class="overflow-hidden max-sm:min-h-11 max-sm:min-w-[var(--calendar-cell-width)] short-touch:h-11"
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
