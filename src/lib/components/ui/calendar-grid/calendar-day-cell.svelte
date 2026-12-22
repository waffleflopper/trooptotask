<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';
	import type { CalendarDayMark, CalendarDayTone } from './calendar-day-tone.js';

	type Props = Omit<HTMLButtonAttributes, 'children' | 'type'> & {
		tone?: CalendarDayTone;
		mark?: CalendarDayMark;
		/** Draws the left rule that opens a week in the long-range view. */
		weekStart?: boolean;
		/** Draws the right and bottom grid rules. Turn it off for the thin columns of the long-range view. */
		bordered?: boolean;
		/** With `day`, stacks a weekday over a day number: the look of a date header. */
		weekday?: string;
		day?: string | number;
		children?: Snippet;
	};

	const TONES: Record<CalendarDayTone, string> = {
		weekend: 'bg-muted',
		holiday: 'bg-warning-muted',
		onboarding: 'bg-accent/10',
		today: 'bg-primary/10'
	};

	let {
		tone,
		mark = 'none',
		weekStart = false,
		bordered = true,
		weekday,
		day,
		class: className,
		children,
		...restProps
	}: Props = $props();

	const interactive = $derived(restProps.onclick !== undefined);
	const stacked = $derived(weekday !== undefined || day !== undefined);
</script>

<svelte:element
	this={interactive ? 'button' : 'div'}
	type={interactive ? 'button' : undefined}
	data-slot="calendar-day-cell"
	class={cn(
		'relative min-w-0 text-center',
		tone ? TONES[tone] : 'bg-card',
		bordered && 'border-r border-b',
		weekStart && 'border-l',
		mark === 'today' && 'after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary',
		interactive &&
			'cursor-pointer transition-colors hover:bg-muted focus-visible:z-[2] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none dark:hover:bg-muted/50',
		stacked && 'flex flex-col items-center gap-px py-2 short-touch:justify-center short-touch:py-0',
		className
	)}
	{...restProps}
>
	{#if stacked}
		<span class="font-mono text-xs font-semibold tracking-widest text-muted-foreground uppercase">{weekday}</span>
		<span class="font-heading text-xl leading-none font-bold text-foreground">{day}</span>
	{/if}
	{@render children?.()}
</svelte:element>
