<script lang="ts">
	import { cn } from '$lib/utils.js';
	import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';

	let {
		ref = $bindable(null),
		class: className,
		inset,
		variant = 'default',
		href,
		children,
		...restProps
	}: DropdownMenuPrimitive.ItemProps & {
		inset?: boolean;
		variant?: 'default' | 'destructive';
		/** Renders the item as a link, so "open in a new tab" stays with the browser. */
		href?: string;
	} = $props();

	// The menu turns Enter into a plain click. Ctrl or Cmd with Enter on a link must still reach the browser as a modified click.
	function openLinkWithModifier(event: KeyboardEvent): void {
		if (
			event.key !== 'Enter' ||
			!(event.ctrlKey || event.metaKey) ||
			!(event.currentTarget instanceof HTMLAnchorElement)
		)
			return;
		event.preventDefault();
		event.currentTarget.dispatchEvent(
			new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: event.ctrlKey, metaKey: event.metaKey })
		);
	}
</script>

{#snippet link({ props }: { props: Record<string, unknown> })}
	<a {...props} {href}>{@render children?.()}</a>
{/snippet}

<DropdownMenuPrimitive.Item
	bind:ref
	data-slot="dropdown-menu-item"
	data-inset={inset}
	data-variant={variant}
	class={cn(
		"focus:bg-accent focus:text-accent-foreground pointer-coarse:min-h-11 data-[variant=destructive]:text-destructive-text data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:focus:text-destructive-text data-[variant=destructive]:*:[svg]:text-destructive-text not-data-[variant=destructive]:focus:**:text-accent-foreground gap-1.5 rounded-md px-1.5 py-1 text-sm data-inset:pl-7 [&_svg:not([class*='size-'])]:size-4 group/dropdown-menu-item relative flex cursor-default items-center outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0",
		className
	)}
	child={href ? link : undefined}
	onkeydown={href ? openLinkWithModifier : undefined}
	{children}
	{...restProps}
/>
