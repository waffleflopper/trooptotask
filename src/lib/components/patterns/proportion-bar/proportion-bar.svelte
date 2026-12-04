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
		size === 'compact' ? 'h-1 rounded-[2px]' : 'h-1.5 rounded-[3px]',
		className
	)}
	role="img"
	aria-label="{label}: {shown.map((segment) => `${segment.count} ${segment.label}`).join(', ')}"
>
	{#each shown as segment (segment.key)}
		<span class="basis-0" style:flex-grow={segment.count} style:background-color={segment.color}></span>
	{/each}
</div>
