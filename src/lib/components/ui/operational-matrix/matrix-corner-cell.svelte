<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';

	type Props = HTMLAttributes<HTMLTableCellElement> & {
		children?: Snippet;
		sticky?: boolean;
		/** Tighter padding on a screen under 640px wide or a phone on its side, held either way, with the sticky edges pulled over the frame's border so no row or cell shows past them. */
		snug?: boolean;
		rowSpan?: number;
	};

	let { children, sticky = false, snug = false, rowSpan, class: className, ...restProps }: Props = $props();
</script>

<th
	scope="col"
	rowspan={rowSpan}
	data-slot="operational-matrix-corner-cell"
	data-matrix-column-header
	data-sticky-axis={sticky ? 'both' : undefined}
	class={cn(
		'border border-border bg-muted px-2 py-1.5 text-left align-bottom sm:px-3',
		'eyebrow',
		sticky && 'sticky top-0 left-0 z-30',
		snug && 'max-sm:-top-px max-sm:-left-px max-sm:px-1.5 short-touch:-top-px short-touch:-left-px short-touch:px-1.5',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</th>
