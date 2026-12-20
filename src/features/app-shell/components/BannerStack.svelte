<script lang="ts">
	import type { Snippet } from 'svelte';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte.js';

	interface Props {
		children: Snippet;
	}

	let { children }: Props = $props();

	let stackEl: HTMLDivElement | undefined;

	const phone = new IsMobile();
	const pinned = $derived(!phone.current);

	$effect(() => {
		if (!stackEl || !pinned) return;
		const el = stackEl;

		const observer = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const height = entry.contentRect.height;
				document.documentElement.style.setProperty('--banner-height', `${height}px`);
			}
		});

		observer.observe(el);

		return () => {
			observer.disconnect();
			document.documentElement.style.removeProperty('--banner-height');
		};
	});
</script>

<div
	class="fixed inset-x-0 top-0 z-banner flex flex-col bg-transparent pr-safe pl-safe max-md:static max-md:pr-0 max-md:pl-0"
	data-print-chrome
	bind:this={stackEl}
>
	{@render children()}
</div>
