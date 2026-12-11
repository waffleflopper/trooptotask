<script lang="ts" module>
	export interface AssignmentLaneDay {
		readonly dateLabel: string;
		readonly typeName: string;
		readonly assignee?: { readonly short: string; readonly full: string };
		readonly unavailable?: string;
		readonly open?: (anchor: HTMLElement) => void;
		readonly edit?: () => void;
	}
</script>

<script lang="ts">
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { Button } from '$lib/components/ui/button';

	let { value }: { value: AssignmentLaneDay } = $props();

	const action = $derived(value.assignee ? value.edit : value.open);
	const assigneeName = $derived(
		value.assignee && value.unavailable
			? `${value.assignee.full}, unavailable: ${value.unavailable}`
			: value.assignee?.full
	);
	const title = $derived(
		value.assignee && value.unavailable
			? `${value.assignee.full}. Unavailable: ${value.unavailable}`
			: value.assignee?.full
	);
</script>

{#snippet name(assignee: { short: string })}
	<span class="flex min-w-0 items-center justify-center leading-none">
		{#if value.unavailable}
			<TriangleAlertIcon class="absolute top-0 left-0.5 size-2" aria-hidden="true" />
		{/if}
		<span class="max-w-full truncate">{assignee.short}</span>
	</span>
{/snippet}

{#if action}
	<Button
		variant="cell"
		size="none"
		class="size-full min-w-0 overflow-hidden"
		aria-label={value.assignee
			? `${value.typeName} for ${value.dateLabel}: ${assigneeName}. Edit assignments`
			: `Assign ${value.typeName} for ${value.dateLabel}`}
		{title}
		onclick={(event) => (value.assignee ? value.edit?.() : value.open?.(event.currentTarget))}
	>
		<span
			class={[
				'relative flex size-full min-w-0 items-center justify-center overflow-hidden px-px eyebrow font-semibold',
				value.assignee
					? value.unavailable
						? 'bg-destructive/10 text-destructive-text'
						: 'text-foreground'
					: 'text-primary'
			]}
		>
			{#if value.assignee}
				{@render name(value.assignee)}
			{:else}
				<span
					class="flex h-4 w-5 items-center justify-center rounded-md border border-dashed border-primary text-xs leading-none"
					aria-hidden="true">+</span
				>
			{/if}
		</span>
	</Button>
{:else if value.assignee}
	<span
		class={[
			'relative flex size-full min-w-0 items-center justify-center overflow-hidden px-px font-mono text-xs font-semibold tracking-wide',
			value.unavailable ? 'bg-destructive/10 text-destructive-text' : 'text-foreground'
		]}
		{title}
		><span class="min-w-0 uppercase" aria-hidden="true">{@render name(value.assignee)}</span><span class="sr-only"
			>{value.typeName} for {value.dateLabel}: {assigneeName}</span
		></span
	>
{/if}
