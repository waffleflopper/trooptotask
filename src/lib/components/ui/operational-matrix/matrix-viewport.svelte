<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils.js';

	type Props = HTMLAttributes<HTMLDivElement> & {
		ariaLabel: string;
		virtualized?: boolean;
		onViewportHeightChange?: (height: number) => void;
		children?: Snippet;
	};

	let {
		ariaLabel,
		virtualized = false,
		onViewportHeightChange,
		children,
		class: className,
		...restProps
	}: Props = $props();

	function handleClientHeightChange(height: number): void {
		onViewportHeightChange?.(height);
	}
</script>

<div
	role="region"
	aria-label={ariaLabel}
	data-slot="operational-matrix-viewport"
	data-matrix-viewport
	data-virtualized={virtualized || undefined}
	class={cn('relative w-full min-w-0 overflow-auto rounded-lg border border-border bg-card', className)}
	bind:clientHeight={null, handleClientHeightChange}
	{...restProps}
>
	{@render children?.()}
</div>
