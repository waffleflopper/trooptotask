<script lang="ts">
	import { cn, type WithElementRef } from '$lib/utils.js';
	import type { HTMLTdAttributes } from 'svelte/elements';
	import { cellPadding, getTableDensity } from './table-density.js';

	let { ref = $bindable(null), class: className, children, ...restProps }: WithElementRef<HTMLTdAttributes> = $props();

	const density = getTableDensity();
</script>

<td
	bind:this={ref}
	data-slot="table-cell"
	class={cn(
		'align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0',
		cellPadding[density()],
		'short-touch:[[data-flush-cells]>&]:py-0',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</td>
