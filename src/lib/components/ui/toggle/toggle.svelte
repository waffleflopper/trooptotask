<script lang="ts" module>
	import { type VariantProps, tv } from 'tailwind-variants';

	export const toggleVariants = tv({
		base: "hover:text-foreground aria-pressed:bg-muted focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive data-[state=on]:bg-muted gap-1 rounded-lg text-sm font-medium transition-all [&_svg:not([class*='size-'])]:size-4 group/toggle hover:bg-muted inline-flex items-center justify-center whitespace-nowrap outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
		variants: {
			variant: {
				default: 'bg-transparent',
				outline: 'border-input hover:bg-muted border bg-transparent',
				chip: 'border-border bg-card hover:bg-muted aria-pressed:border-transparent aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 data-[state=on]:bg-foreground data-[state=on]:text-background rounded-full border',
				pill: 'hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 data-[state=on]:bg-foreground data-[state=on]:text-background rounded-full bg-transparent',
				tag: 'rounded-md border border-dashed border-muted-foreground/40 bg-transparent font-mono font-semibold text-muted-foreground hover:border-foreground/50 hover:bg-transparent aria-pressed:border-solid aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 data-[state=on]:bg-foreground data-[state=on]:text-background'
			},
			size: {
				default:
					'h-8 pointer-coarse:min-h-11 pointer-coarse:min-w-11 min-w-8 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
				sm: "h-7 pointer-coarse:min-h-11 pointer-coarse:min-w-11 min-w-7 rounded-[min(var(--radius),12px)] px-2.5 text-[0.8rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
				lg: 'h-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11 min-w-9 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
				chip: 'h-7.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11 gap-1.75 px-3 text-[13px]',
				tag: "h-8 pointer-coarse:min-h-11 pointer-coarse:min-w-11 gap-1.5 px-2.5 text-[13px] [&_svg:not([class*='size-'])]:size-3"
			}
		},
		defaultVariants: {
			variant: 'default',
			size: 'default'
		}
	});

	export type ToggleVariant = VariantProps<typeof toggleVariants>['variant'];
	export type ToggleSize = VariantProps<typeof toggleVariants>['size'];
	export type ToggleVariants = VariantProps<typeof toggleVariants>;
</script>

<script lang="ts">
	import { Toggle as TogglePrimitive } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';
	import type { Snippet } from 'svelte';

	let {
		ref = $bindable(null),
		pressed = $bindable(false),
		class: className,
		size = 'default',
		variant = 'default',
		children,
		...restProps
	}: WithoutChildrenOrChild<TogglePrimitive.RootProps> & {
		variant?: ToggleVariant;
		size?: ToggleSize;
		children?: Snippet;
	} = $props();
</script>

<TogglePrimitive.Root
	bind:ref
	bind:pressed
	data-slot="toggle"
	class={cn(toggleVariants({ variant, size }), className)}
	{...restProps}
>
	{@render children?.()}
</TogglePrimitive.Root>
