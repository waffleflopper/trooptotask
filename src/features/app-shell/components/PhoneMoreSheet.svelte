<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick, type Snippet } from 'svelte';
	import Building2 from '@lucide/svelte/icons/building-2';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import CircleHelp from '@lucide/svelte/icons/circle-help';
	import CircleUser from '@lucide/svelte/icons/circle-user';
	import LogOut from '@lucide/svelte/icons/log-out';
	import Megaphone from '@lucide/svelte/icons/megaphone';
	import MessageSquareText from '@lucide/svelte/icons/message-square-text';
	import Moon from '@lucide/svelte/icons/moon';
	import Settings from '@lucide/svelte/icons/settings';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Sun from '@lucide/svelte/icons/sun';
	import * as Sheet from '$lib/components/ui/sheet/index.js';
	import OrgNavIcon from './OrgNavIcon.svelte';
	import { isOrgNavItemActive, isOrgNavSubItemActive, type OrgNavItem } from './orgNavigation';

	interface Unit {
		id: string;
		name: string;
		role: string;
		urlSegment?: string;
	}

	interface Props {
		open: boolean;
		navItems: OrgNavItem[];
		pathname: string;
		orgId: string;
		currentUnit: Unit;
		units: Unit[];
		unitsOpen: boolean;
		unitsLoading: boolean;
		unitsFailed: boolean;
		isMultiOrg: boolean;
		onSwitchUnit: (orgId: string, orgUrlSegment?: string) => void;
		unitSettingsHref: string | null;
		signedInName: string;
		email: string | null;
		roleLine: string;
		accountHref: string;
		twoFactorHref: string | null;
		onWhatsNew?: () => void;
		onFeedback?: () => void;
		onHelp?: () => void;
		onToggleTheme: () => void;
		isDarkTheme: boolean;
		actions?: Snippet<[placement: 'header' | 'menu']>;
	}

	let {
		open = $bindable(),
		navItems,
		pathname,
		orgId,
		currentUnit,
		units,
		unitsOpen = $bindable(),
		unitsLoading,
		unitsFailed,
		isMultiOrg,
		onSwitchUnit,
		unitSettingsHref,
		signedInName,
		email,
		roleLine,
		accountHref,
		twoFactorHref,
		onWhatsNew,
		onFeedback,
		onHelp,
		onToggleTheme,
		isDarkTheme,
		actions
	}: Props = $props();

	// The tabs cover the primary lanes. Their sub-pages stay here because the desktop sidebar offers them too.
	const links = $derived(
		navItems.flatMap((item) => [
			...(item.primary
				? []
				: [{ ...item, active: isOrgNavItemActive(pathname, item), label: item.label, icon: item.icon }]),
			...(item.children ?? [])
				.filter((sub) => sub.visible)
				.map((sub) => ({
					id: sub.id,
					href: sub.href,
					label: sub.label,
					icon: item.icon,
					active: isOrgNavSubItemActive(pathname, sub)
				}))
		])
	);

	afterNavigate(() => {
		open = false;
	});

	/** Closes the sheet first, so what opens next takes focus from the More tab and not from a row that is leaving. */
	async function closeThen(action: (() => void) | undefined) {
		open = false;
		await tick();
		action?.();
	}

	// SvelteKit reads the link from the same click, so the sheet closes without cancelling it.
	function closeForLink(event: MouseEvent) {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		open = false;
	}

	function initials(name: string) {
		return name
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((word) => word[0]?.toUpperCase())
			.join('');
	}

	const row =
		'flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 aria-[current=page]:font-semibold aria-[current=page]:text-accent-text';
	// Without its own colour, a bare link takes the accent from app.css and reads as the current page.
	const linkRow = `${row} text-foreground`;
</script>

<Sheet.Root bind:open>
	<Sheet.Content side="bottom" class="max-h-17/20">
		<Sheet.Header>
			<Sheet.Title>More</Sheet.Title>
			<Sheet.Description class="sr-only">Other areas, your unit and your account.</Sheet.Description>
		</Sheet.Header>
		<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2" data-phone-more>
			{#if links.length}
				<ul aria-label="Areas">
					{#each links as link (link.id)}
						<li>
							<a
								href={resolve(link.href as '/')}
								class={linkRow}
								aria-current={link.active ? 'page' : undefined}
								onclick={closeForLink}
							>
								<OrgNavIcon icon={link.icon} size={18} />
								<span class="min-w-0 flex-1 truncate">{link.label}</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}

			<section aria-label="Unit" class="border-t border-border py-1">
				<button type="button" class={row} aria-expanded={unitsOpen} onclick={() => (unitsOpen = !unitsOpen)}>
					<span
						class="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-xs font-semibold"
						aria-hidden="true"
					>
						{initials(currentUnit.name)}
					</span>
					<span class="grid min-w-0 flex-1">
						<span class="truncate font-medium">{currentUnit.name}</span>
						<span class="truncate text-xs text-muted-foreground">Switch unit</span>
					</span>
					<ChevronDown class={['size-4 shrink-0', unitsOpen && 'rotate-180']} aria-hidden="true" />
				</button>
				{#if unitsOpen}
					<ul aria-label="Units" class="bg-muted/50">
						{#each units as unit (unit.id)}
							<li>
								<button
									type="button"
									class={row}
									aria-current={unit.id === orgId ? 'true' : undefined}
									disabled={unit.id === orgId && !isMultiOrg}
									onclick={() => closeThen(() => onSwitchUnit(unit.id, unit.urlSegment))}
								>
									<span class="grid min-w-0 flex-1">
										<span class="truncate font-medium">{unit.name}</span>
										<span class="truncate text-xs text-muted-foreground">{unit.role}</span>
									</span>
									{#if unit.id === orgId}
										<Check class="size-4 shrink-0 text-primary" aria-hidden="true" />
									{/if}
								</button>
							</li>
						{/each}
					</ul>
					<div role="status">
						{#if unitsFailed}
							<p class="px-4 py-2 text-sm text-muted-foreground">Could not load units. Reopen to retry.</p>
						{:else if unitsLoading}
							<p class="px-4 py-2 text-sm text-muted-foreground">Loading units...</p>
						{/if}
					</div>
					{#if isMultiOrg}
						<a href={resolve('/dashboard?show=all')} class={linkRow} onclick={closeForLink}>
							<Building2 class="size-4.5 shrink-0" aria-hidden="true" />
							Manage Units
						</a>
					{/if}
				{/if}
				{#if unitSettingsHref}
					<a href={resolve(unitSettingsHref as '/')} class={linkRow} onclick={closeForLink}>
						<Settings class="size-4.5 shrink-0" aria-hidden="true" />
						Unit settings
					</a>
				{/if}
			</section>

			<section aria-label="This screen" class="border-t border-border py-1">
				{#if onHelp}
					<button type="button" class={row} onclick={() => closeThen(onHelp)}>
						<CircleHelp class="size-4.5 shrink-0" aria-hidden="true" />
						Help
					</button>
				{/if}
				<button type="button" class={row} onclick={onToggleTheme}>
					{#if isDarkTheme}
						<Sun class="size-4.5 shrink-0" aria-hidden="true" />
						Light mode
					{:else}
						<Moon class="size-4.5 shrink-0" aria-hidden="true" />
						Dark mode
					{/if}
				</button>
				{@render actions?.('menu')}
			</section>

			<section aria-label="Account" class="border-t border-border py-1">
				<div class="grid gap-0.5 px-4 py-2">
					<p class="truncate text-sm font-medium">{signedInName}</p>
					{#if email && email !== signedInName}
						<p class="truncate text-xs text-muted-foreground">{email}</p>
					{/if}
					<p class="truncate text-xs text-muted-foreground">{roleLine}</p>
				</div>
				<a href={resolve(accountHref as '/')} class={linkRow} onclick={closeForLink}>
					<CircleUser class="size-4.5 shrink-0" aria-hidden="true" />
					Account
				</a>
				{#if twoFactorHref}
					<a href={twoFactorHref} class={linkRow} onclick={closeForLink}>
						<ShieldCheck class="size-4.5 shrink-0" aria-hidden="true" />
						<span class="grid">
							Turn on two-factor
							<span class="text-xs text-muted-foreground">A code from your phone at sign-in</span>
						</span>
					</a>
				{/if}
				{#if onWhatsNew}
					<button type="button" class={row} onclick={() => closeThen(onWhatsNew)}>
						<Megaphone class="size-4.5 shrink-0" aria-hidden="true" />
						What's new
					</button>
				{/if}
				{#if onFeedback}
					<button type="button" class={row} onclick={() => closeThen(onFeedback)}>
						<MessageSquareText class="size-4.5 shrink-0" aria-hidden="true" />
						Send feedback
					</button>
				{/if}
				<form method="POST" action={resolve('/auth/logout')}>
					<button type="submit" class={[row, 'text-destructive-text']}>
						<LogOut class="size-4.5 shrink-0" aria-hidden="true" />
						Sign out
					</button>
				</form>
			</section>
		</div>
	</Sheet.Content>
</Sheet.Root>
