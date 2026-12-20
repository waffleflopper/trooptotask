<script lang="ts" module>
	export type Side = 'top' | 'right' | 'bottom' | 'left';
</script>

<script lang="ts">
	import { Dialog as SheetPrimitive } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import SheetPortal from './sheet-portal.svelte';
	import SheetOverlay from './sheet-overlay.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import XIcon from '@lucide/svelte/icons/x';
	import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';
	import type { ComponentProps } from 'svelte';
	import { keepFocusInside } from '$lib/components/ui/dialog/index.js';
	import { keepAboveKeyboard } from './keep-above-keyboard';
	import { swipeToDismiss } from './swipe-to-dismiss';

	let {
		ref = $bindable(null),
		class: className,
		side = 'right',
		showCloseButton = true,
		layer = 'sheet',
		portalProps,
		children,
		...restProps
	}: WithoutChildrenOrChild<SheetPrimitive.ContentProps> & {
		portalProps?: WithoutChildrenOrChild<ComponentProps<typeof SheetPortal>>;
		side?: Side;
		showCloseButton?: boolean;
		layer?: 'sheet' | 'dialog';
		children: Snippet;
	} = $props();

	let swipeClose = $state<HTMLButtonElement | null>(null);

	// A swipe is a press outside the sheet: the same handler runs, and the same refusal keeps it open.
	function dismiss() {
		if (restProps.interactOutsideBehavior === 'ignore') return;
		const press = new PointerEvent('pointerdown', { cancelable: true });
		restProps.onInteractOutside?.(press);
		if (!press.defaultPrevented) swipeClose?.click();
	}

	// As on a dialog's backdrop: pressing outside a bottom sheet must not move focus out of the modal.
	function keepFocus(event: MouseEvent) {
		event.preventDefault();
	}
</script>

<SheetPortal {...portalProps}>
	<SheetOverlay
		class={layer === 'dialog' ? 'z-50' : 'z-sheet'}
		onmousedown={side === 'bottom' ? keepFocus : undefined}
	/>
	<SheetPrimitive.Content {...restProps}>
		{#snippet child({ props })}
			<div
				bind:this={ref}
				data-slot="sheet-content"
				data-side={side}
				{...props}
				{@attach keepFocusInside}
				{@attach side === 'bottom' && swipeToDismiss(dismiss)}
				{@attach side === 'bottom' && keepAboveKeyboard}
				class={cn(
					layer === 'dialog' ? 'z-50' : 'z-sheet',
					'bg-popover text-popover-foreground fixed flex flex-col gap-4 bg-clip-padding outline-none text-sm shadow-lg transition duration-200 ease-in-out data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=bottom]:rounded-t-xl data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[side=bottom]:data-[state=open]:slide-in-from-bottom-10 data-[side=left]:data-[state=open]:slide-in-from-left-10 data-[side=right]:data-[state=open]:slide-in-from-right-10 data-[side=top]:data-[state=open]:slide-in-from-top-10 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[side=bottom]:data-[state=closed]:slide-out-to-bottom-10 data-[side=left]:data-[state=closed]:slide-out-to-left-10 data-[side=right]:data-[state=closed]:slide-out-to-right-10 data-[side=top]:data-[state=closed]:slide-out-to-top-10',
					'data-[side=bottom]:pb-safe data-[side=bottom]:pl-safe data-[side=bottom]:pr-safe data-[side=left]:pb-safe data-[side=left]:pl-safe data-[side=right]:pb-safe data-[side=right]:pr-safe',
					'max-md:data-[side=left]:pt-safe max-md:data-[side=right]:pt-safe max-md:data-[side=top]:pt-safe',
					className
				)}
			>
				{#if side === 'bottom'}
					<div
						data-slot="sheet-grabber"
						class="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border"
						aria-hidden="true"
					></div>
					<SheetPrimitive.Close
						bind:ref={swipeClose}
						data-slot="sheet-swipe-close"
						aria-label="Dismiss"
						tabindex={-1}
						hidden
					/>
				{/if}
				{@render children?.()}
				{#if showCloseButton}
					<SheetPrimitive.Close data-slot="sheet-close">
						{#snippet child({ props })}
							<Button
								variant="ghost"
								class={cn(
									'absolute top-3 right-3',
									side !== 'left' && 'right-[calc(--spacing(3)+var(--safe-right))]',
									side !== 'bottom' && 'max-md:top-[calc(--spacing(3)+var(--safe-top))]'
								)}
								size="icon-sm"
								{...props}
							>
								<XIcon />
								<span class="sr-only">Close</span>
							</Button>
						{/snippet}
					</SheetPrimitive.Close>
				{/if}
			</div>
		{/snippet}
	</SheetPrimitive.Content>
</SheetPortal>
