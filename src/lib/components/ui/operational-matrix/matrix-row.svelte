<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';
	import type { OperationalMatrixRow } from './matrix-types.js';

	type Props = HTMLAttributes<HTMLTableRowElement> & {
		row: OperationalMatrixRow;
		children?: Snippet;
		virtualIndex?: number;
	};

	let { row, children, virtualIndex, class: className, ...restProps }: Props = $props();
</script>

<tr
	data-slot="operational-matrix-row"
	data-matrix-row
	data-row-id={row.id}
	data-disabled={row.disabled || undefined}
	data-readonly={row.readOnly || undefined}
	aria-rowindex={virtualIndex}
	class={cn('bg-card hover:bg-muted/20', className)}
	{...restProps}
>
	{@render children?.()}
</tr>
