<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as Sheet from '$lib/components/ui/sheet';
	import { cn } from '$lib/utils';
	import { getAppDialogState } from './app-dialog-context';

	type DialogContentProps = ComponentProps<typeof Dialog.Content>;

	type Props = Omit<DialogContentProps, 'children' | 'size'> & {
		children?: Snippet;
		showCloseButton?: boolean;
		size?: 'default' | 'wide' | 'fullscreen';
		presentation?: 'dialog' | 'sheet';
		narrow?: 'centered' | 'sheet';
		/** Set when the caller sizes the dialog to fill the screen below lg. */
		insetsBelowLg?: boolean;
	};

	let {
		children,
		showCloseButton = true,
		size = 'default',
		presentation = 'dialog',
		narrow = 'centered',
		insetsBelowLg = false,
		class: className,
		ref = $bindable(null),
		...restProps
	}: Props = $props();

	const dialog = getAppDialogState();
	const phone = new Sheet.PhoneAtOpen(() => dialog.open);
	const fullHeight = $derived(presentation === 'sheet' || narrow === 'sheet' || size === 'fullscreen');
	const primitiveSize = $derived(size === 'wide' || size === 'fullscreen' ? 'wide' : 'default');
</script>

{#if phone.current}
	<Sheet.Content
		bind:ref
		side="bottom"
		layer={presentation === 'sheet' ? 'sheet' : 'dialog'}
		aria-busy={dialog.busy || undefined}
		showCloseButton={showCloseButton && !dialog.closeBlocked}
		escapeKeydownBehavior={dialog.closeBlocked ? 'ignore' : 'close'}
		interactOutsideBehavior={dialog.closeBlocked ? 'ignore' : 'close'}
		restoreScrollDelay={0}
		class={cn(
			'gap-0 data-[side=bottom]:max-h-[calc(100dvh-var(--safe-top)-0.5rem)] [&_[data-slot=app-dialog-header]]:pt-3 [&>[data-slot=app-dialog-body]]:flex-1 [&>form>[data-slot=app-dialog-body]]:flex-1',
			fullHeight && 'data-[side=bottom]:h-[calc(100dvh-var(--safe-top)-0.5rem)]',
			dialog.tone === 'destructive' && 'border-t-4 border-t-destructive',
			className
		)}
		{...restProps}
	>
		{@render children?.()}
	</Sheet.Content>
{:else if presentation === 'sheet'}
	<Sheet.Content
		bind:ref
		aria-busy={dialog.busy || undefined}
		showCloseButton={showCloseButton && !dialog.closeBlocked}
		escapeKeydownBehavior={dialog.closeBlocked ? 'ignore' : 'close'}
		interactOutsideBehavior={dialog.closeBlocked ? 'ignore' : 'close'}
		restoreScrollDelay={0}
		class={cn(
			'w-full gap-0 data-[side=right]:max-sm:w-full sm:max-w-md [&>[data-slot=app-dialog-body]]:flex-1 [&>form>[data-slot=app-dialog-body]]:flex-1',
			'has-data-[slot=app-dialog-footer]:data-[side=right]:pb-0 [&_[data-slot=app-dialog-footer]]:pb-[calc(--spacing(3.5)+var(--safe-bottom))]',
			size === 'wide' && 'data-[side=right]:w-full data-[side=right]:sm:max-w-140',
			className
		)}
		{...restProps}
	>
		{@render children?.()}
	</Sheet.Content>
{:else}
	<Dialog.Content
		bind:ref
		aria-busy={dialog.busy || undefined}
		size={primitiveSize}
		showCloseButton={showCloseButton && !dialog.closeBlocked}
		escapeKeydownBehavior={dialog.closeBlocked ? 'ignore' : 'close'}
		interactOutsideBehavior={dialog.closeBlocked ? 'ignore' : 'close'}
		restoreScrollDelay={0}
		class={cn(
			'max-h-[min(42rem,calc(100dvh-2rem-2*max(var(--safe-top),var(--safe-bottom))))] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-lg',
			size === 'wide' && 'sm:max-w-3xl',
			size === 'fullscreen' && 'h-[calc(100dvh-2rem)] sm:max-w-5xl',
			narrow === 'sheet' &&
				'max-sm:inset-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:pt-safe max-sm:ring-0 max-sm:[&>button]:top-[calc(--spacing(2)+var(--safe-top))] max-sm:[&_[data-slot=app-dialog-footer]]:pb-[calc(--spacing(3.5)+var(--safe-bottom))]',
			insetsBelowLg &&
				'max-lg:left-(--safe-left) max-lg:translate-x-0 max-lg:pt-safe max-lg:[&>button]:top-[calc(--spacing(2)+var(--safe-top))] max-lg:[&_[data-slot=app-dialog-footer]]:pb-[calc(--spacing(3.5)+var(--safe-bottom))]',
			dialog.tone === 'destructive' && 'border-t-4 border-t-destructive',
			className
		)}
		{...restProps}
	>
		{@render children?.()}
	</Dialog.Content>
{/if}
