<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import type { CalendarDateHeaderState } from '$features/calendar/utils/calendarRenderState';

	interface Props {
		groupName: string;
		level?: number;
		count?: number;
		isCollapsed?: boolean;
		isPinned?: boolean;
		onToggle?: () => void;
		onPinToggle?: () => void;
		outCounts?: readonly number[];
		days?: readonly Pick<CalendarDateHeaderState, 'dateKey' | 'dateLabel'>[];
	}

	let {
		groupName,
		level = 0,
		count,
		isCollapsed = false,
		isPinned = false,
		onToggle,
		onPinToggle,
		outCounts,
		days = []
	}: Props = $props();
</script>

<div
	class={[
		'relative flex h-full w-full min-w-[calc(var(--calendar-personnel-column-width)+(var(--calendar-cell-width)*var(--dates-count)))] border-b border-border text-foreground',
		level === 0 ? 'bg-muted' : 'bg-card'
	]}
	data-band-level={level}
>
	<div
		class={[
			'sticky left-0 z-4 flex min-w-[var(--calendar-personnel-column-width)] shrink-0 items-stretch border-r border-border',
			level === 0 ? 'bg-muted' : 'bg-card',
			outCounts
				? 'max-w-[var(--calendar-personnel-column-width)]'
				: 'max-w-[calc(var(--calendar-personnel-column-width)*2)]'
		]}
	>
		<Button
			variant="cell"
			size="none"
			class="h-full min-w-0 flex-1 justify-start"
			aria-expanded={!isCollapsed}
			onclick={onToggle}
		>
			<span
				class={[
					'flex min-w-0 flex-1 items-center eyebrow font-semibold text-foreground',
					level === 0 ? 'gap-2 px-3 py-2' : 'gap-1.75 py-0 pr-3 pl-(--group-indent)'
				]}
				style:--group-indent="{14 + 16 * level}px"
			>
				<span class={['shrink-0', level === 0 ? 'w-3' : 'w-2.5']} aria-hidden="true">{isCollapsed ? '▶' : '▼'}</span>
				<span class="truncate">{groupName}</span>
				{#if count !== undefined}
					<span class="shrink-0 font-normal tabular-nums">{count}</span>
				{/if}
			</span>
		</Button>
		{#if onPinToggle}
			<div class="flex h-full min-w-14.5 border-l border-border">
				<Button
					variant="cell"
					size="none"
					class="h-full w-full"
					onclick={onPinToggle}
					aria-pressed={isPinned}
					title={isPinned ? 'Unpin group' : 'Pin group to top'}
				>
					<span class="eyebrow">{isPinned ? 'Pinned' : 'Pin'}</span>
				</Button>
			</div>
		{/if}
	</div>
	{#if outCounts}
		<div
			class="absolute inset-y-0 right-0 left-[var(--calendar-personnel-column-width)] grid grid-cols-[repeat(var(--dates-count),minmax(var(--calendar-cell-width),1fr))] items-center"
		>
			{#each days as day, index (day.dateKey)}
				{@const count = outCounts[index] ?? 0}
				<span class="text-center font-mono text-xs font-semibold text-foreground">
					{#if count > 0}
						<span aria-hidden="true">−{count}</span>
						<span class="sr-only">{day.dateLabel}: {count} out</span>
					{/if}
				</span>
			{/each}
		</div>
	{/if}
</div>
