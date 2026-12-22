<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';
	import type { OperationalMatrixColumn } from './matrix-types.js';

	type Props = HTMLAttributes<HTMLTableCellElement> & {
		column: OperationalMatrixColumn;
		children?: Snippet;
		sticky?: boolean;
		/** Tighter padding on a screen under 640px wide or a phone on its side, held either way, with the sticky edge pulled up over the frame's border so no row shows above it. */
		snug?: boolean;
		orientation?: 'horizontal' | 'vertical';
	};

	let {
		column,
		children,
		sticky = false,
		snug = false,
		orientation = 'horizontal',
		class: className,
		...restProps
	}: Props = $props();
</script>

<th
	scope="col"
	data-slot="operational-matrix-column-header"
	data-matrix-column-header
	data-column-id={column.id}
	data-disabled={column.disabled || undefined}
	data-readonly={column.readOnly || undefined}
	data-sticky-axis={sticky ? 'block-start' : undefined}
	data-orientation={orientation}
	class={cn(
		'border border-border bg-muted px-1 py-1.5 text-center align-bottom',
		'eyebrow',
		sticky && 'sticky top-0 z-20',
		snug && 'max-sm:-top-px max-sm:px-0 short-touch:-top-px short-touch:py-0.5 short-touch:pr-11 short-touch:pl-1',
		orientation === 'vertical' && 'h-44 w-12 min-w-12 max-w-12 px-1 py-2 max-md:landscape:h-32',
		className
	)}
	{...restProps}
>
	{#if orientation === 'vertical'}
		<span
			data-slot="operational-matrix-column-header-label"
			class="mx-auto flex h-40 w-10 items-center justify-center overflow-hidden max-md:landscape:h-28"
		>
			<span
				class="-rotate-90 grid w-36 max-w-36 gap-1 whitespace-normal text-center text-xs leading-tight max-md:landscape:w-28 max-md:landscape:max-w-28"
			>
				{#if children}
					{@render children()}
				{:else}
					{column.label}
				{/if}
			</span>
		</span>
	{:else if children}
		{@render children()}
	{:else}
		{column.label}
	{/if}
</th>
