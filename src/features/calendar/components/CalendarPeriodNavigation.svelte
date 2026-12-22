<script lang="ts" module>
	import type { Snippet } from 'svelte';
	import type { CalendarViewMode } from '$features/calendar/utils/calendarRange';

	const TITLE_TEST_IDS: Record<CalendarViewMode, string> = {
		agenda: 'calendar-week-label',
		week: 'calendar-week-label',
		month: 'calendar-month-label',
		'3-month': 'long-range-date-label'
	};

	export interface MonthPickerStyle {
		look?: 'title' | 'toolbar';
	}

	export interface PeriodControls {
		monthPicker: Snippet<[MonthPickerStyle?]>;
		previous: Snippet;
		next: Snippet;
		today: Snippet;
	}
</script>

<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { Button } from '$lib/components/ui/button';
	import { calendarPeriod, shiftCalendarPeriod } from '$features/calendar/utils/calendarRange';
	import MonthYearPicker from './MonthYearPicker.svelte';

	interface Props {
		view: CalendarViewMode;
		anchor: Date;
		onAnchorChange: (anchor: Date) => void;
		onToday?: () => void;
		disabled?: boolean;
		/** A second copy of the controls for the header of a phone on its side: the short title, and no test ids, because the
		 *  copy in the page is still there. */
		compact?: boolean;
		layout: Snippet<[PeriodControls]>;
	}

	let { view, anchor, onAnchorChange, onToday, disabled = false, compact = false, layout }: Props = $props();

	const period = $derived(calendarPeriod(anchor, view));

	let container = $state<HTMLElement | null>(null);
	let pickerOpen = $state(false);
	let pickerTrigger = $state<HTMLElement | null>(null);
	let pickerPosition = $state({ left: 0, top: 0 });
	const pickerAttributes = $derived({
		'data-testid': compact ? undefined : TITLE_TEST_IDS[view],
		disabled,
		'aria-expanded': pickerOpen,
		'aria-haspopup': 'dialog' as const,
		onmousedown: (event: MouseEvent) => event.stopPropagation(),
		onclick: togglePicker
	});

	function togglePicker() {
		if (!pickerOpen && container && pickerTrigger) {
			const box = container.getBoundingClientRect();
			const trigger = pickerTrigger.getBoundingClientRect();
			pickerPosition = { left: trigger.left - box.left, top: trigger.bottom - box.top + 8 };
		}
		pickerOpen = !pickerOpen;
	}

	function closePickerToTrigger() {
		pickerOpen = false;
		pickerTrigger?.focus();
	}

	function selectMonth(year: number, month: number) {
		onAnchorChange(new Date(year, month, 1));
		closePickerToTrigger();
	}

	function goToToday() {
		const now = new Date();
		onAnchorChange(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
		onToday?.();
	}
</script>

{#snippet monthPicker(style: MonthPickerStyle = {})}
	{#if style.look === 'toolbar'}
		<Button bind:ref={pickerTrigger} variant="outline" size="sm" {...pickerAttributes}>
			{#if compact}
				<span aria-hidden="true">{period.shortTitle}</span>
				<span class="sr-only">{period.title}</span>
			{:else}
				{period.title}
			{/if}
		</Button>
	{:else}
		<Button bind:ref={pickerTrigger} variant="ghost" size="none" class="-mx-2 h-auto" {...pickerAttributes}>
			<span class="px-2 py-0.5 font-heading text-3xl font-semibold tracking-tight">{period.title}</span>
		</Button>
	{/if}
{/snippet}

{#snippet previous()}
	<Button
		variant="outline"
		size="icon-sm"
		{disabled}
		aria-label={period.previousLabel}
		onclick={() => onAnchorChange(shiftCalendarPeriod(anchor, view, -1))}
	>
		<ChevronLeftIcon aria-hidden="true" />
	</Button>
{/snippet}

{#snippet next()}
	<Button
		variant="outline"
		size="icon-sm"
		{disabled}
		aria-label={period.nextLabel}
		onclick={() => onAnchorChange(shiftCalendarPeriod(anchor, view, 1))}
	>
		<ChevronRightIcon aria-hidden="true" />
	</Button>
{/snippet}

{#snippet today()}
	<Button variant="outline" size="sm" {disabled} onclick={goToToday}>Today</Button>
{/snippet}

<div bind:this={container} class="relative shrink-0">
	{@render layout({ monthPicker, previous, next, today })}
	{#if pickerOpen}
		<div
			class="absolute top-(--picker-top) left-(--picker-left) z-50"
			style:--picker-left="{pickerPosition.left}px"
			style:--picker-top="{pickerPosition.top}px"
		>
			<MonthYearPicker
				year={anchor.getFullYear()}
				month={anchor.getMonth()}
				onSelect={selectMonth}
				onEscape={closePickerToTrigger}
				onOutsideClick={() => (pickerOpen = false)}
			/>
		</div>
	{/if}
</div>
