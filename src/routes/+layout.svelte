<script lang="ts">
	import '../app.css';
	import { themeStore } from '$lib/stores/theme.svelte';
	import { showSubGroups } from '$lib/stores/showSubGroups.svelte';
	import { onMount } from 'svelte';
	import { afterNavigate, invalidate } from '$app/navigation';
	import { deferToIdle } from '$lib/web/deferToIdle';
	import { holdHeightOnBack } from '$lib/web/holdHeightOnBack';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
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

	// A navigation can swap a dark-topped page for an app page, or back.
	afterNavigate(() => themeStore.applyToDocument());

	holdHeightOnBack(new IsMobile());
</script>

<svelte:body onclick={navigateWithoutRefreshOnSameUrlClick} />

<div class="flex flex-col max-md:min-h-dvh md:h-dvh">
	{@render children()}
</div>
<div class="contents" data-print-chrome>
	<Toaster />
	<UpdateAvailableNotice />
</div>
