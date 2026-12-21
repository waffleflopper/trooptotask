<script lang="ts">
	import { Skeleton } from '$lib/components/ui/skeleton/index.js';
</script>

<aside
	aria-label="Help"
	aria-busy="true"
	data-print-chrome
	class="fixed right-0 bottom-0 top-[calc(var(--banner-height,0px)+3.5rem)] max-md:top-[calc(var(--header-height)+var(--safe-top))] max-md:bottom-[calc(var(--tab-bar-height)+var(--safe-bottom))] max-md:pb-0 md:top-[calc(var(--banner-height,0px)+4rem)] md:right-2 md:bottom-2 md:overflow-hidden md:rounded-br-md z-sheet pr-safe pb-safe max-md:touch-pinch-zoom flex w-full flex-col border-l border-border bg-background shadow-xl short-touch:max-sm:w-[calc(100%-var(--nav-rail-width)-var(--safe-left))] sm:w-110"
>
	<div class="shrink-0 border-b border-border px-6 pt-4 pb-5">
		<Skeleton class="h-3 w-10" />
		<Skeleton class="mt-2 h-8 w-40" />
		<Skeleton class="mt-4 h-10 w-full" />
	</div>
	<div class="grid content-start gap-4 px-6 pt-5">
		<Skeleton class="h-4 w-24" />
		<Skeleton class="h-20 w-full" />
		<Skeleton class="h-16 w-full" />
		<Skeleton class="h-16 w-full" />
	</div>
</aside>
