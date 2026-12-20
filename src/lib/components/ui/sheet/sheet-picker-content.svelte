<script lang="ts">
	import { Dialog as SheetPrimitive } from 'bits-ui';
	import type { ComponentProps, Snippet } from 'svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { setFieldContext } from '$lib/components/ui/field/index.js';
	import { cn } from '$lib/utils.js';
	import SheetContent from './sheet-content.svelte';

	type Props = Omit<ComponentProps<typeof SheetContent>, 'side' | 'layer' | 'showCloseButton' | 'title'> & {
		/** What is being picked, shown at the top of the sheet. */
		title: string;
		/** Set when the picker brings its own Done button. */
		ownsDone?: boolean;
		children: Snippet;
	};

	let { ref = $bindable(null), title, ownsDone = false, class: className, children, ...restProps }: Props = $props();

	// The picker's inputs are not the field that opened it.
	setFieldContext(undefined);
</script>

<SheetContent
	bind:ref
	side="bottom"
	layer="dialog"
	showCloseButton={false}
	class={cn('gap-0 data-[side=bottom]:max-h-[calc(100dvh-var(--safe-top)-0.5rem)]', className)}
	{...restProps}
>
	<SheetPrimitive.Title class="shrink-0 px-4 pt-3 pb-2 text-base font-semibold">{title}</SheetPrimitive.Title>
	{@render children()}
	{#if !ownsDone}
		<div class="shrink-0 border-t px-4 py-3">
			<SheetPrimitive.Close>
				{#snippet child({ props })}
					<Button {...props} class="h-11 w-full">Done</Button>
				{/snippet}
			</SheetPrimitive.Close>
		</div>
	{/if}
</SheetContent>
