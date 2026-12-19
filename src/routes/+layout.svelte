<script lang="ts">
	import '../app.css';
	import { themeStore } from '$lib/stores/theme.svelte';
	import { showSubGroups } from '$lib/stores/showSubGroups.svelte';
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { deferToIdle } from '$lib/web/deferToIdle';
	import { rememberViewerTimeZone, VIEWER_DAY_DEPENDENCY } from '$lib/utils/viewerTimeZone';
	import { navigateWithoutRefreshOnSameUrlClick } from '$lib/utils/sameUrlLinkClick';
	import { Toaster, UpdateAvailableNotice } from '$lib/components/ui/sonner';

	let { children } = $props();

	onMount(() => {
		themeStore.init();
		showSubGroups.init();
		if (rememberViewerTimeZone()) void invalidate(VIEWER_DAY_DEPENDENCY);

		const cancelIdle = deferToIdle(() => {
			void Promise.all([import('@vercel/analytics'), import('@vercel/speed-insights')])
				.then(([{ inject }, { injectSpeedInsights }]) => {
					inject();
					injectSpeedInsights();
				})
				.catch(() => {});
		});

		return () => {
			cancelIdle();
		};
	});

	// The app's own theme choice can differ from the system's, which is all a media query in app.html can see.
	$effect(() => {
		const theme = themeStore.current;
		for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
			meta.media = meta.dataset.scheme === theme ? 'all' : 'not all';
		}
	});
</script>

<svelte:body onclick={navigateWithoutRefreshOnSameUrlClick} />

<div class="flex h-dvh flex-col">
	{@render children()}
</div>
<div class="contents" data-print-chrome>
	<Toaster />
	<UpdateAvailableNotice />
</div>
