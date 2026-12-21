<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button/index.js';

	let { onClose }: { onClose: () => void } = $props();
</script>

<aside
	aria-label="Help"
	data-print-chrome
	class="fixed right-0 bottom-0 top-[calc(var(--banner-height,0px)+3.5rem)] max-md:top-[calc(var(--header-height)+var(--safe-top))] max-md:bottom-[calc(var(--tab-bar-height)+var(--safe-bottom))] max-md:pb-0 md:top-[calc(var(--banner-height,0px)+4rem)] md:right-2 md:bottom-2 md:overflow-hidden md:rounded-br-md z-sheet pr-safe pb-safe max-md:touch-pinch-zoom flex w-full flex-col border-l border-border bg-background shadow-xl short-touch:max-sm:w-[calc(100%-var(--nav-rail-width)-var(--safe-left))] sm:w-110"
>
	<header class="shrink-0 border-b border-border px-6 pt-4 pb-5">
		<div class="flex items-start justify-between gap-3">
			<div class="min-w-0">
				<p class="font-heading text-xs font-semibold tracking-widest text-accent-text uppercase">Help</p>
				<h2 class="mt-1 font-heading text-3xl leading-none font-extrabold tracking-tight uppercase">How do I…</h2>
			</div>
			<Button variant="ghost" size="icon-sm" aria-label="Close help" onclick={onClose} class="shrink-0">
				<X />
			</Button>
		</div>
	</header>
	<div role="alert" class="grid content-start justify-items-start gap-3 px-6 pt-5">
		<p class="text-sm leading-relaxed">Help could not load. Check your connection and reload the page.</p>
		<Button variant="outline" size="sm" onclick={() => location.reload()}>Reload page</Button>
	</div>
</aside>
