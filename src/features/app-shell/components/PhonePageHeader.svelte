<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import { getOrgPhonePage } from './orgNavigation';

	let { orgUrlSegment }: { orgUrlSegment: string } = $props();

	const shown = $derived(getOrgPhonePage(page.route.id, orgUrlSegment, page.params.step));

	// A record page names itself in `breadcrumbLabel`, as a promise where the record is still streaming. The last
	// name is kept by path while that promise is pending, so reloading the same record does not flash its noun. A load
	// that settles without a name, such as a refused one, forgets it.
	let named = $state<{ path: string; name: string } | null>(null);
	$effect(() => {
		if (!shown.record) return;
		const path = page.url.pathname;
		let live = true;
		const settle = (name: unknown) => {
			if (live) named = typeof name === 'string' ? { path, name } : null;
		};
		void Promise.resolve(page.data.breadcrumbLabel).then(settle, () => settle(null));
		return () => {
			live = false;
		};
	});

	const title = $derived.by(() => {
		if (!shown.record) return shown.title;
		const label: unknown = page.data.breadcrumbLabel;
		if (typeof label === 'string') return label;
		return named?.path === page.url.pathname ? named.name : shown.title;
	});
</script>

<div class="flex min-w-0 flex-1 items-center gap-1 md:hidden" data-phone-page-header>
	{#if shown.back}
		<a
			href={resolve(shown.back.href as '/')}
			class="-ml-1 flex h-11 min-w-11 shrink-0 items-center gap-0.5 rounded-md pr-1.5 text-sm font-medium text-accent-text outline-none focus-visible:ring-2 focus-visible:ring-ring"
			aria-label={`Back to ${shown.back.label}`}
		>
			<ChevronLeft class="size-5" aria-hidden="true" />
			<span>{shown.back.label}</span>
		</a>
	{/if}
	<p
		class={['min-w-0 truncate font-heading text-xl font-bold', !shown.back && 'pointer-coarse:max-sm:pl-2']}
		data-phone-title
	>
		{title}
	</p>
</div>
