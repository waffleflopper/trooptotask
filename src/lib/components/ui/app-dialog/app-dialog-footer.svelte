<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';
	import { cn, type WithElementRef } from '$lib/utils';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>, HTMLDivElement> & { children?: Snippet } = $props();
</script>

<div
	bind:this={ref}
	data-slot="app-dialog-footer"
	class={cn(
		'border-border bg-muted flex shrink-0 flex-col-reverse gap-2 border-t px-6 py-3.5 sm:flex-row sm:items-center sm:justify-end',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</div>
