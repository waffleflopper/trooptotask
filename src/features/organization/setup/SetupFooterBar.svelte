<script lang="ts">
	import type { Snippet } from 'svelte';

	let { error, children }: { error: string | null; children: Snippet } = $props();

	function publishHeight(footer: HTMLElement) {
		const observer = new ResizeObserver(() => {
			document.documentElement.style.setProperty('--setup-footer-height', `${footer.offsetHeight}px`);
		});
		observer.observe(footer);
		return () => {
			observer.disconnect();
			document.documentElement.style.removeProperty('--setup-footer-height');
		};
	}
</script>

<div
	{@attach publishHeight}
	data-bottom-inset
	class="sticky bottom-(--tab-bar-height) isolate z-10 mt-auto grid gap-2 pt-3 pb-[calc(--spacing(3)+var(--safe-bottom))] [--setup-scroll-margin:calc(0px)] before:absolute before:inset-y-0 before:-inset-x-[calc(100vmax)] before:-z-10 before:border-t before:border-border before:bg-background sm:pt-3.5 sm:pb-[calc(--spacing(3.5)+var(--safe-bottom))]"
>
	{#if error}
		<p role="alert" class="text-sm leading-5 text-destructive-text">Couldn't save. {error}</p>
	{/if}
	<div class="@container flex items-center gap-3">
		{@render children()}
	</div>
</div>
