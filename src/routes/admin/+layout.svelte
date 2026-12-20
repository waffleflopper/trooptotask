<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { onDeparture } from '$lib/stores/core/unsavedWork.svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import AdminSearch from '$features/platform-admin/components/AdminSearch.svelte';
	import { ADMIN_SECTIONS, isAdminSectionActive, type AdminSection } from '$features/platform-admin/sections';
	import { BrandWordmark } from '$lib/components/patterns/brand-wordmark';
	import * as Breadcrumb from '$lib/components/ui/breadcrumb';
	import { themeStore } from '$lib/stores/theme.svelte';
	import { cn } from '$lib/utils';
	import { MediaQuery } from 'svelte/reactivity';

	let { children, data } = $props();

	const isActive = (section: AdminSection) => isAdminSectionActive(section, page.url.pathname);
	const currentSection = $derived(ADMIN_SECTIONS.find(isActive));
	const leafLabel = $derived(
		typeof page.data?.breadcrumbLabel === 'string' ? (page.data.breadcrumbLabel as string) : undefined
	);

	// Dialogs, menus and toasts mount on the document body, outside this layout's serif.
	$effect(() => {
		document.body.classList.add('font-body');
		return () => document.body.classList.remove('font-body');
	});

	let openCount = $state<number | null>(null);
	$effect(() => {
		const pending = data.inboxOpenCount;
		let current = true;
		void pending?.then((count) => {
			if (current) openCount = count;
		});
		return () => {
			current = false;
		};
	});

	const phone = new MediaQuery('max-width: 639.98px', false);

	let menuOpen = $state(false);
	let menuButton = $state<HTMLButtonElement | null>(null);
	let returnFocusToMenu = false;
	onDeparture(({ type }) => {
		returnFocusToMenu = menuOpen && (type === 'link' || type === 'goto');
		menuOpen = false;
	});
	afterNavigate(() => {
		if (!returnFocusToMenu) return;
		returnFocusToMenu = false;
		menuButton?.focus();
	});

	function closeMenuOnEscape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !menuOpen) return;
		menuOpen = false;
		menuButton?.focus();
	}
</script>

<!-- The dark phone header hides at lg, so a resize can change the browser bar color. -->
<svelte:window onkeydown={closeMenuOnEscape} onresize={() => themeStore.applyToDocument()} />

{#snippet nav()}
	<nav aria-label="Platform admin">
		<ul class="grid gap-0.5">
			{#each ADMIN_SECTIONS as section (section.key)}
				{@const active = isActive(section)}
				<li>
					<a
						href={resolve(section.href as '/')}
						aria-current={active ? 'page' : undefined}
						class={cn(
							'flex min-h-8 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors',
							'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
							active
								? 'bg-muted font-semibold text-foreground'
								: 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
						)}
					>
						<span>{section.label}</span>
						{#if section.key === 'inbox' && openCount}
							<span
								class="rounded-full bg-accent px-2 py-px font-mono text-xs leading-3.5 font-semibold text-accent-foreground tabular-nums"
							>
								{openCount}<span class="sr-only"> open</span>
							</span>
						{/if}
					</a>
				</li>
			{/each}
		</ul>
	</nav>
{/snippet}

{#snippet operator()}
	<div class="grid gap-2.5 border-t border-border px-2 pt-3">
		<div class="grid min-w-0 gap-0.5">
			<span class="truncate text-sm font-semibold text-foreground">{data.adminEmail ?? 'Operator'}</span>
			<span class="font-mono text-xs text-muted-foreground">Operator · two-factor on</span>
		</div>
		<a
			href={resolve('/dashboard')}
			class="w-fit rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
		>
			<span aria-hidden="true">←</span> Back to the app
		</a>
	</div>
{/snippet}

<div class="flex h-svh min-h-0 flex-col bg-sidebar font-body text-foreground lg:flex-row lg:p-2 lg:pl-0">
	<aside data-theme="dark" class="hidden w-55 shrink-0 flex-col gap-6 px-3 py-5 lg:flex">
		<BrandWordmark variant="platform" class="px-2" />
		{@render nav()}
		<div class="flex-1"></div>
		{@render operator()}
	</aside>

	<header data-theme="dark" data-dark-top class="shrink-0 max-md:pt-safe lg:hidden">
		<div class="flex items-center gap-3 px-4 py-3.5">
			<BrandWordmark variant="platform" />
			<button
				bind:this={menuButton}
				type="button"
				class="ml-auto h-8 rounded-lg border border-border px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				aria-expanded={menuOpen}
				aria-controls="admin-menu"
				onclick={() => (menuOpen = !menuOpen)}
			>
				Menu
			</button>
		</div>
		{#if menuOpen}
			<div id="admin-menu" class="grid gap-5 border-t border-border px-3 pt-3 pb-4">
				{@render nav()}
				{#if phone.current}<AdminSearch />{/if}
				{@render operator()}
			</div>
		{/if}
	</header>

	<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background lg:rounded-md">
		<div class="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4 max-sm:hidden">
			<Breadcrumb.Root class="min-w-0 flex-1" aria-label="Current section">
				<Breadcrumb.List class="flex-nowrap overflow-hidden">
					<Breadcrumb.Item>
						{#if currentSection}
							<Breadcrumb.Link href={resolve('/admin')}>Platform</Breadcrumb.Link>
						{:else}
							<Breadcrumb.Page>Platform</Breadcrumb.Page>
						{/if}
					</Breadcrumb.Item>
					{#if currentSection}
						<Breadcrumb.Separator />
						<Breadcrumb.Item class="min-w-0">
							{#if leafLabel}
								<Breadcrumb.Link href={resolve(currentSection.href as '/')} class="truncate">
									{currentSection.label}
								</Breadcrumb.Link>
							{:else}
								<Breadcrumb.Page class="truncate">{currentSection.label}</Breadcrumb.Page>
							{/if}
						</Breadcrumb.Item>
					{/if}
					{#if leafLabel}
						<Breadcrumb.Separator />
						<Breadcrumb.Item class="min-w-0">
							<Breadcrumb.Page class="truncate">{leafLabel}</Breadcrumb.Page>
						</Breadcrumb.Item>
					{/if}
				</Breadcrumb.List>
			</Breadcrumb.Root>
			{#if !phone.current}<div class="w-80 shrink-0 max-md:w-64"><AdminSearch /></div>{/if}
		</div>
		<!-- Positioned so absolutely placed descendants, such as sr-only labels, scroll inside it instead of growing the window. -->
		<main
			id="main-content"
			tabindex="-1"
			class="relative min-h-0 w-full min-w-0 flex-1 overflow-y-auto outline-none max-md:pb-safe"
		>
			{@render children()}
		</main>
	</div>
</div>
