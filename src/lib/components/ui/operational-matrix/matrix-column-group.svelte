<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';

	type Props = HTMLAttributes<HTMLTableCellElement> & {
		label?: string;
		columnSpan: number;
		children?: Snippet;
		sticky?: boolean;
	};

	let { label, columnSpan, children, sticky = false, class: className, ...restProps }: Props = $props();
</script>

<th
	scope="colgroup"
	colspan={columnSpan}
	data-slot="operational-matrix-column-group"
	data-matrix-column-header
	data-sticky-axis={sticky ? 'block-start' : undefined}
	class={cn(
		'border border-border bg-muted px-2 py-1.5 text-center sm:px-3',
		'font-mono text-xs font-medium uppercase tracking-wider text-muted-foreground',
		sticky && 'sticky top-0 z-20',
		className
	)}
	{...restProps}
>
	{#if children}
		{@render children()}
	{:else}
		{label}
	{/if}
</th>
