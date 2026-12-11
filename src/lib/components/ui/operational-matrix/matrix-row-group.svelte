<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';
	import type { OperationalMatrixRowGroup } from './matrix-types.js';

	type Props = HTMLAttributes<HTMLTableRowElement> & {
		group: OperationalMatrixRowGroup;
		columnSpan?: number;
		children?: Snippet;
		trailing?: Snippet;
		virtualIndex?: number;
	};

	let { group, columnSpan, children, trailing, virtualIndex, class: className, ...restProps }: Props = $props();
</script>

<tr
	data-slot="operational-matrix-row-group"
	data-matrix-row-group
	data-row-group-id={group.id}
	data-collapsed={group.collapsed || undefined}
	aria-rowindex={virtualIndex}
	class={cn('bg-muted', className)}
	{...restProps}
>
	<th
		scope="rowgroup"
		colspan={columnSpan}
		class="sticky left-0 z-10 border border-border bg-muted px-2 py-1.5 text-left text-xs font-semibold tracking-wider text-foreground uppercase sm:px-3"
	>
		{#if children}
			{@render children()}
		{:else}
			{group.label}
		{/if}
	</th>
	{@render trailing?.()}
</tr>
