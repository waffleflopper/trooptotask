<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';

	type Props = HTMLAttributes<HTMLTableCellElement> & {
		children?: Snippet;
		sticky?: boolean;
		rowSpan?: number;
	};

	let { children, sticky = false, rowSpan, class: className, ...restProps }: Props = $props();
</script>

<th
	scope="col"
	rowspan={rowSpan}
	data-slot="operational-matrix-corner-cell"
	data-matrix-column-header
	data-sticky-axis={sticky ? 'both' : undefined}
	class={cn(
		'border border-border bg-muted px-2 py-1.5 text-left align-bottom sm:px-3',
		'font-mono text-xs font-medium uppercase tracking-wider text-muted-foreground',
		sticky && 'sticky top-0 left-0 z-30',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</th>
