<script lang="ts">
	import { resolve } from '$app/paths';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import OrgNavIcon from './OrgNavIcon.svelte';
	import { isOrgNavItemActive, type OrgNavItem } from './orgNavigation';

	interface Props {
		navItems: OrgNavItem[];
		pathname: string;
		moreOpen: boolean;
		onMore: () => void;
	}

	let { navItems, pathname, moreOpen, onMore }: Props = $props();

	const tabs = $derived(navItems.filter((item) => item.primary));
	const inMore = $derived(!tabs.some((item) => isOrgNavItemActive(pathname, item)));

	// On its side the tabs stand in a column. A tab is at least 44 CSS pixels tall at any text size (`calc()` keeps the
	// value out of `rem`, which grows with the text), and the icon is 22 pixels, so five tabs fit a 320px screen at 200%
	// text. A tab never shrinks below its content, so a column too short for all five, such as one with a keyboard open,
	// scrolls.
	const tab =
		'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-active:text-accent-text short-touch:min-h-[calc(44px)] short-touch:flex-auto short-touch:shrink-0';

	let nav: HTMLElement | undefined = $state();

	// Brings the current tab into view in a column that scrolls, when the page changes and when the column's height does
	// (a turn, a keyboard). `block: 'nearest'` moves only the column, and nothing here takes focus.
	$effect(() => {
		const column = nav;
		if (!column) return;
		void pathname;
		const reveal = () => {
			if (column.scrollHeight > column.clientHeight)
				column.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
		};
		reveal();
		const observer = new ResizeObserver(reveal);
		observer.observe(column);
		return () => observer.disconnect();
	});
</script>

<nav
	bind:this={nav}
	aria-label="Main"
	class="fixed inset-x-0 bottom-0 z-20 flex h-[calc(var(--tab-bar-height)+var(--safe-bottom))] border-t border-border bg-background pr-safe pb-safe pl-safe md:hidden short-touch:inset-y-0 short-touch:right-auto short-touch:h-auto short-touch:w-[calc(var(--nav-rail-width)+var(--safe-left))] short-touch:flex-col short-touch:overflow-y-auto short-touch:border-t-0 short-touch:border-r short-touch:pt-safe short-touch:pr-0"
	data-phone-tab-bar
	data-print-chrome
>
	{#each tabs as item (item.id)}
		{@const active = isOrgNavItemActive(pathname, item)}
		<a
			href={resolve(item.href as '/')}
			class={tab}
			aria-current={active ? 'page' : undefined}
			data-active={active ? '' : undefined}
		>
			<OrgNavIcon icon={item.icon} />
			<span class="max-w-full truncate">{item.label}</span>
		</a>
	{/each}
	<button
		type="button"
		class={tab}
		aria-haspopup="dialog"
		aria-expanded={moreOpen}
		data-active={inMore ? '' : undefined}
		data-help-trigger
		onclick={onMore}
	>
		<Ellipsis size={22} aria-hidden="true" />
		<span class="max-w-full truncate">More</span>
	</button>
</nav>
