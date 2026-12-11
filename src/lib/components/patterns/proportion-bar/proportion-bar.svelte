<script lang="ts" module>
	export interface ProportionBarSegment {
		key: string;
		label: string;
		count: number;
		color: string;
	}
</script>

<script lang="ts">
	import { cn } from '$lib/utils.js';

	let {
		segments,
		label,
		size = 'default',
		class: className
	}: {
		segments: ProportionBarSegment[];
		label: string;
		size?: 'default' | 'compact';
		class?: string;
	} = $props();

	const shown = $derived(segments.filter((segment) => segment.count > 0));
</script>

<div
	class={cn(
		'flex w-30 shrink-0 gap-px overflow-clip bg-muted-foreground/15',
		size === 'compact' ? 'h-1 rounded-sm' : 'h-1.5 rounded-md',
		className
	)}
	role="img"
	aria-label="{label}: {shown.map((segment) => `${segment.count} ${segment.label}`).join(', ')}"
>
	{#each shown as segment (segment.key)}
		<span
			class="grow-(--segment-count) basis-0 bg-(--segment-color)"
			style:--segment-count={segment.count}
			style:--segment-color={segment.color}
		></span>
	{/each}
</div>
