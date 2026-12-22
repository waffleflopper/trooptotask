<script lang="ts" module>
	import type { CalendarViewMode } from '$features/calendar/utils/calendarRange';

	const VIEWS: readonly { value: CalendarViewMode; label: string }[] = [
		{ value: 'agenda', label: 'Agenda' },
		{ value: 'week', label: 'Week' },
		{ value: 'month', label: 'Month' },
		{ value: '3-month', label: '3-Month' }
	];
</script>

<script lang="ts">
	import * as Select from '$lib/components/ui/select';
	import CalendarPeriodNavigation from './CalendarPeriodNavigation.svelte';

	interface Props {
		view: CalendarViewMode;
		anchor: Date;
		onAnchorChange: (anchor: Date) => void;
		onToday: () => void;
		onViewChange: (view: CalendarViewMode) => void;
	}

	let { view, anchor, onAnchorChange, onToday, onViewChange }: Props = $props();

	const viewLabel = $derived(VIEWS.find((item) => item.value === view)?.label ?? view);

	function chooseView(value: string) {
		const chosen = VIEWS.find((item) => item.value === value);
		if (chosen) onViewChange(chosen.value);
	}
</script>

<!-- The period controls of a phone on its side, drawn in the header beside the page's own toolbar. The title row of the
     page is hidden there, so these are the only copy a screen reader meets. -->
<CalendarPeriodNavigation compact {view} {anchor} {onAnchorChange} {onToday}>
	{#snippet layout({ monthPicker, previous, next, today })}
		<div role="group" aria-label="Calendar period" class="flex flex-wrap items-center gap-1">
			{@render monthPicker({ look: 'toolbar' })}
			{@render previous()}
			{@render next()}
			{@render today()}
			<Select.Root type="single" bind:value={() => view, chooseView}>
				<Select.Trigger aria-label="Calendar view">
					<span>{viewLabel}</span>
				</Select.Trigger>
				<Select.Content>
					{#each VIEWS as item (item.value)}
						<Select.Item value={item.value} label={item.label} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>
	{/snippet}
</CalendarPeriodNavigation>
