<script lang="ts">
	import { cn, type WithElementRef } from '$lib/utils.js';
	import type { HTMLThAttributes } from 'svelte/elements';
	import { getTableDensity, headPadding } from './table-density.js';

	let { ref = $bindable(null), class: className, children, ...restProps }: WithElementRef<HTMLThAttributes> = $props();

	const density = getTableDensity();
</script>

<th
	bind:this={ref}
	data-slot="table-head"
	class={cn(
		'text-foreground text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0',
		headPadding[density()],
		className
	)}
	{...restProps}
>
	{@render children?.()}
</th>
