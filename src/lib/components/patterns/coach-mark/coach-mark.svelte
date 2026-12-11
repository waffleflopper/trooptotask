<script lang="ts">
	import type { Snippet } from 'svelte';
	import XIcon from '@lucide/svelte/icons/x';
	import { cn } from '$lib/utils';

	let {
		open,
		id,
		title,
		body,
		onDismiss,
		children,
		class: className
	}: {
		open: boolean;
		id: string;
		title: string;
		body?: string;
		onDismiss: () => void;
		children: Snippet;
		class?: string;
	} = $props();

	function dismissOnEscape(node: HTMLElement) {
		function onkeydown(event: KeyboardEvent) {
			if (!open || event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			onDismiss();
		}
		node.addEventListener('keydown', onkeydown);
		return () => node.removeEventListener('keydown', onkeydown);
	}
</script>

<div class={cn('grid', className)} {@attach dismissOnEscape}>
	{@render children()}
	{#if open}
		<div {id} data-slot="coach-mark" data-theme="dark" class="mt-2.5 flex flex-col bg-transparent">
			<svg aria-hidden="true" width="14" height="7" viewBox="0 0 14 7" class="ml-7 shrink-0 fill-background">
				<path d="M0 7L7 0l7 7z" />
			</svg>
			<div
				class="flex items-start gap-2.5 rounded-md bg-background py-3.5 pr-3.5 pl-4 shadow-[0_10px_24px_rgb(0_0_0/0.24)]"
			>
				<div class="grid flex-1 gap-1.5">
					<p class="text-sm leading-[19px] font-semibold text-foreground">{title}</p>
					{#if body}<p class="text-[13px] leading-[18px] text-muted-foreground">{body}</p>{/if}
				</div>
				<button
					type="button"
					aria-label="Dismiss hint"
					class="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
					onclick={onDismiss}
				>
					<XIcon aria-hidden="true" class="size-3" />
				</button>
			</div>
		</div>
	{/if}
</div>
