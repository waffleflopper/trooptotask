<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';
	import { cn, type WithElementRef } from '$lib/utils';
	import { getAppDialogState } from './app-dialog-context';

	let {
		ref = $bindable(null),
		class: className,
		eyebrow,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>, HTMLDivElement> & {
		eyebrow?: string;
		children?: Snippet;
	} = $props();

	const { tone } = getAppDialogState();
</script>

<div
	bind:this={ref}
	data-slot="app-dialog-header"
	class={cn('border-border flex flex-col gap-1 border-b pt-5.5 pr-12 pb-4 pl-6', className)}
	{...restProps}
>
	{#if eyebrow}
		<p
			class={cn(
				'font-mono text-[11px] leading-[14px] font-medium tracking-[0.08em] uppercase',
				tone === 'destructive' ? 'text-destructive-text' : 'text-muted-foreground'
			)}
		>
			{eyebrow}
		</p>
	{/if}
	{@render children?.()}
</div>
