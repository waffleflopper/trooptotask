<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import type { Attachment } from 'svelte/attachments';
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

	// The back link names its list until that name would cost the title its end. Then it shrinks to its arrow and keeps
	// the name for assistive technology. The choice compares the title's full width with the room left beside the full
	// link, never with what is showing now, so it cannot flip back and forth.
	let arrowOnly = $state(false);
	const fitTitle: Attachment<HTMLElement> = (header) => {
		// Read here so a new title or back name measures again.
		void [title, shown.back?.label];
		const measure = () => {
			const heading = header.querySelector<HTMLElement>('[data-phone-title]');
			const link = header.querySelector<HTMLElement>('[data-phone-back]');
			const full = header.querySelector<HTMLElement>('[data-phone-back-full]');
			if (!heading || !link || !full) {
				arrowOnly = false;
				return;
			}
			const gap = parseFloat(getComputedStyle(header).columnGap) || 0;
			const pull = parseFloat(getComputedStyle(link).marginLeft) || 0;
			arrowOnly = heading.scrollWidth + gap + full.offsetWidth + pull > header.clientWidth;
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(header);
		void document.fonts?.ready.then(measure);
		return () => observer.disconnect();
	};
</script>

<div class="flex min-w-0 flex-1 items-center gap-1 md:hidden" data-phone-page-header {@attach fitTitle}>
	{#if shown.back}
		<a
			href={resolve(shown.back.href as '/')}
			class="-ml-1 flex h-11 min-w-11 shrink-0 items-center gap-0.5 rounded-md pr-1.5 text-sm font-medium text-accent-text outline-none focus-visible:ring-2 focus-visible:ring-ring"
			aria-label={`Back to ${shown.back.label}`}
			data-phone-back
		>
			<ChevronLeft class="size-5" aria-hidden="true" />
			<span class={arrowOnly ? 'sr-only' : undefined}>{shown.back.label}</span>
		</a>
		<span
			class="invisible absolute flex items-center gap-0.5 pr-1.5 text-sm font-medium whitespace-nowrap"
			aria-hidden="true"
			data-phone-back-full
		>
			<ChevronLeft class="size-5" />
			{shown.back.label}
		</span>
	{/if}
	<p
		class={['min-w-0 truncate font-heading text-xl font-bold', !shown.back && 'pointer-coarse:max-sm:pl-2']}
		data-phone-title
	>
		{title}
	</p>
</div>
