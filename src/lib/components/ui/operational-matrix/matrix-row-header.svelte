<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';
	import type { OperationalMatrixRow } from './matrix-types.js';

	type Props = HTMLAttributes<HTMLTableCellElement> & {
		row: OperationalMatrixRow;
		children?: Snippet;
		sticky?: boolean;
		/** Tighter padding on a screen under 640px wide or a phone on its side, held either way, with the sticky edge pulled over the frame's border so no cell shows past it. */
		snug?: boolean;
	};

	let { row, children, sticky = false, snug = false, class: className, ...restProps }: Props = $props();
</script>

<th
	scope="row"
	data-slot="operational-matrix-row-header"
	data-matrix-row-header
	data-row-id={row.id}
	data-disabled={row.disabled || undefined}
	data-readonly={row.readOnly || undefined}
	data-sticky-axis={sticky ? 'inline-start' : undefined}
	class={cn(
		'border border-border bg-card px-2 py-1.5 text-left align-middle font-normal sm:px-3',
		sticky && 'sticky left-0 z-10',
		snug && 'max-sm:-left-px max-sm:px-1.5 max-sm:py-0 short-touch:-left-px short-touch:px-1.5 short-touch:py-0',
		className
	)}
	{...restProps}
>
	{#if children}
		{@render children()}
	{:else}
		{row.label}
	{/if}
</th>
