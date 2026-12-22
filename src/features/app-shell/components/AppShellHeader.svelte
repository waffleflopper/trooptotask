<script module lang="ts">
	import { invalidate } from '$app/navigation';
	import { ACCOUNT_NOTIFICATIONS_DEPENDENCY } from '$features/notifications';
	import { toastStore } from '$lib/stores/toast.svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';

	type PendingDelete = { userId: string; orgId: string | null; unread: boolean; segment: string };

	const pendingDeletes = new SvelteMap<string, PendingDelete>();
	const deletedNotifications = new SvelteSet<string>();
	const deleteListeners = new Set<(deleted: PendingDelete) => void>();
	const sendingDeletes = new Set<string>();

	function requestNotificationDelete(id: string, segment: string) {
		return fetch(`/org/${segment}/api/notifications`, {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id }),
			keepalive: true
		});
	}

	async function sendNotificationDelete(id: string) {
		const pending = pendingDeletes.get(id);
		if (!pending || sendingDeletes.has(id)) return;
		sendingDeletes.add(id);
		try {
			const response = await requestNotificationDelete(id, pending.segment);
			if (!response.ok) throw new Error('Could not delete notification');
			deletedNotifications.add(id);
			const deleted = pendingDeletes.get(id);
			if (deleted) for (const listener of deleteListeners) listener(deleted);
			void invalidate(ACCOUNT_NOTIFICATIONS_DEPENDENCY, true);
		} catch {
			toastStore.error('Could not delete the notification. Try again.');
		} finally {
			sendingDeletes.delete(id);
			pendingDeletes.delete(id);
		}
	}

	if (typeof window !== 'undefined') {
		window.addEventListener('pagehide', (event) => {
			if (event.persisted) return;
			for (const [id, { segment }] of pendingDeletes) {
				if (!sendingDeletes.has(id)) void requestNotificationDelete(id, segment).catch(() => {});
			}
		});
	}
</script>

<script lang="ts">
	import type { OrganizationSwitcherOrg } from '$features/app-shell/contracts';
	import type { SignedInAccount } from '$features/identity/contracts';
	import { accountLabel, mfaSetupHref } from '$features/identity';
	import type { Notification } from '$features/notifications/contracts';
	import { notificationHref } from '$features/notifications';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { onDestroy, tick, untrack } from 'svelte';
	import type { Snippet } from 'svelte';
	import Bell from '@lucide/svelte/icons/bell';
	import Building2 from '@lucide/svelte/icons/building-2';
	import Check from '@lucide/svelte/icons/check';
	import ChevronsUpDownIcon from '@lucide/svelte/icons/chevrons-up-down';
	import CircleHelp from '@lucide/svelte/icons/circle-help';
	import CircleUser from '@lucide/svelte/icons/circle-user';
	import LogOut from '@lucide/svelte/icons/log-out';
	import Megaphone from '@lucide/svelte/icons/megaphone';
	import MessageSquareText from '@lucide/svelte/icons/message-square-text';
	import Moon from '@lucide/svelte/icons/moon';
	import Search from '@lucide/svelte/icons/search';
	import Settings from '@lucide/svelte/icons/settings';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Sun from '@lucide/svelte/icons/sun';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { MEMBERSHIP_ROLE_LABELS, type CapabilityMap, type MembershipRole } from '$lib/access/memberAccessShape';
	import type { FeatureKey } from '$lib/access/featureSwitches';
	import { formatRelativeDate } from '$lib/utils/dates';
	import AppShellNavigation from './AppShellNavigation.svelte';
	import PersonSearchPalette from './PersonSearchPalette.svelte';
	import PhoneMoreSheet from './PhoneMoreSheet.svelte';
	import PhonePageHeader from './PhonePageHeader.svelte';
	import PhoneTabBar from './PhoneTabBar.svelte';
	import { openPersonSearch } from '../personSearchNavigation';
	import { getOrgBreadcrumbs, getOrgNavigation, orgSwitchHref } from './orgNavigation';
	import * as Breadcrumb from '$lib/components/ui/breadcrumb/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Separator } from '$lib/components/ui/separator/index.js';
	import * as Sidebar from '$lib/components/ui/sidebar/index.js';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte.js';

	interface Props {
		orgId: string;
		userId: string;
		orgUrlSegment?: string;
		orgName: string;
		userRole: MembershipRole;
		membershipId?: string | null;
		capabilityMap: CapabilityMap;
		disabledFeatures: FeatureKey[];
		account: SignedInAccount;
		unreadNotificationCount: Promise<number | null>;
		onToggleTheme: () => void;
		isDarkTheme: boolean;
		onFeedback?: () => void;
		onHelp?: () => void;
		helpOpen?: boolean;
		onWhatsNew?: () => void;
		/** Page-supplied actions, shown in the header and, on phones, in More. */
		actions?: Snippet<[placement: 'header' | 'menu']>;
		sidebarOpen?: boolean;
		banner?: Snippet;
		children?: Snippet;
	}

	let {
		orgId,
		userId,
		orgUrlSegment = orgId,
		orgName,
		userRole,
		membershipId = null,
		capabilityMap,
		disabledFeatures,
		account,
		unreadNotificationCount,
		onToggleTheme,
		isDarkTheme,
		onFeedback,
		onHelp,
		helpOpen = false,
		onWhatsNew,
		actions,
		sidebarOpen = true,
		banner,
		children
	}: Props = $props();
	let sidebarIsOpen = $state(untrack(() => sidebarOpen));

	const isMobile = new IsMobile();
	let moreOpen = $state(false);
	let orgSwitcherOpen = $state(false);
	let orgSwitcherOrgs = $state<OrganizationSwitcherOrg[]>([]);
	let orgSwitcherLoaded = $state(false);
	let orgSwitcherLoading = $state(false);
	let orgSwitcherLoadFailed = $state(false);
	let orgSwitcherGeneration = 0;
	let active = true;
	onDestroy(() => {
		active = false;
	});
	let notificationsOpen = $state(false);
	let notifications = $state<Notification[]>([]);
	let notificationsLoaded = $state(false);
	let notificationsLoading = $state(false);
	let notificationsWriting = $state(false);
	let notificationsLoadFailed = $state(false);
	let notificationCountFailed = $state(false);
	let notificationGeneration = 0;
	let notificationCountRequest = 0;
	let notificationCountLoading = $state(false);
	let localUnreadCount = $state(0);
	function countsHere({ userId: owner, orgId: org }: PendingDelete) {
		return owner === userId && (org === null || org === orgId);
	}

	const shownNotifications = $derived(
		notifications.filter((item) => !pendingDeletes.has(item.id) && !deletedNotifications.has(item.id))
	);
	const notificationScope = $derived(`${userId}/${orgId}/${orgUrlSegment}/${membershipId ?? ''}`);
	const shownUnreadCount = $derived(
		Math.max(
			0,
			localUnreadCount - [...pendingDeletes.values()].filter((item) => item.unread && countsHere(item)).length
		)
	);
	const pathname = $derived(page.url.pathname);
	const pendingPathname = $derived(navigating.to?.url.pathname ?? pathname);
	let navigationProgressVisible = $state(false);
	const routeLeafLabel = $derived(
		typeof page.data?.breadcrumbLabel === 'string' ? page.data.breadcrumbLabel : undefined
	);
	const allNavItems = $derived(getOrgNavigation(orgUrlSegment, capabilityMap, disabledFeatures));
	const navItems = $derived(allNavItems.filter((item) => item.visible));
	const canSearchPeople = $derived(navItems.some((item) => item.id === 'personnel'));
	const settingsPath = $derived(`/org/${orgUrlSegment}/settings`);
	const inSettings = (path: string) => path === settingsPath || path.startsWith(`${settingsPath}/`);
	const accountPath = $derived(`/org/${orgUrlSegment}/account`);
	const inAccount = $derived(pendingPathname.startsWith(`${accountPath}/`));
	const signedInAs = $derived(accountLabel(account));
	const crumbPath = $derived.by(() => {
		const target = navigating.to?.url.pathname;
		return target && inSettings(target) && inSettings(pathname) ? target : pathname;
	});
	const breadcrumbs = $derived(getOrgBreadcrumbs(crumbPath, orgName, allNavItems, routeLeafLabel));
	function crumbPosition(index: number, count: number) {
		if (count > 1 && index === 0) return 'first';
		if (count > 1 && index === count - 1) return 'last';
		return 'middle';
	}
	const activeOrg = $derived({
		...(orgSwitcherOrgs.find((org) => org.id === orgId) ?? { id: orgId, role: userRole, urlSegment: orgUrlSegment }),
		name: orgName
	});
	const visibleOrgs = $derived(
		orgSwitcherLoaded ? orgSwitcherOrgs.map((org) => (org.id === orgId ? activeOrg : org)) : [activeOrg]
	);
	const isMultiOrg = $derived(orgSwitcherLoaded && orgSwitcherOrgs.length > 1);
	const canAccessOrganizationSettings = $derived(userRole === 'owner' || userRole === 'admin');

	function getInitials(value: string) {
		const words = value
			.split(/\s+/)
			.map((word) => word.trim())
			.filter(Boolean);
		return words
			.slice(0, 2)
			.map((word) => word[0]?.toUpperCase() ?? '')
			.join('');
	}

	function submitLogout(event: MouseEvent) {
		event.preventDefault();
		(event.currentTarget as HTMLElement).closest('form')?.requestSubmit();
	}

	function switchOrg(targetOrgId: string, targetOrgUrlSegment: string = targetOrgId) {
		if (targetOrgId === orgId) return;

		void goto(resolve(orgSwitchHref(pathname, orgUrlSegment, targetOrgUrlSegment) as '/'));
	}

	async function loadOrgSwitcherOrgs() {
		if (orgSwitcherLoaded || orgSwitcherLoading) return;
		const scope = notificationScope;
		const generation = orgSwitcherGeneration;
		const segment = orgUrlSegment;
		const isCurrent = () => active && scope === notificationScope && generation === orgSwitcherGeneration;
		orgSwitcherLoading = true;
		orgSwitcherLoadFailed = false;
		try {
			const response = await fetch(`/org/${segment}/api/app-shell-chrome?part=organization-switcher`);
			if (!response.ok) throw new Error('Could not load units');
			const result = await response.json();
			if (!isCurrent()) return;
			if (!result?.ok || !Array.isArray(result.organizations)) throw new Error('Could not load units');
			orgSwitcherOrgs = result.organizations;
			orgSwitcherLoaded = true;
		} catch {
			if (isCurrent()) orgSwitcherLoadFailed = true;
		} finally {
			if (isCurrent()) orgSwitcherLoading = false;
		}
	}

	function isCurrentNotificationRequest(scope: string, generation: number) {
		return active && scope === notificationScope && generation === notificationGeneration;
	}

	async function fetchUnreadNotificationCount(segment: string): Promise<number | null> {
		try {
			const response = await fetch(`/org/${segment}/api/app-shell-chrome?part=notification-count`);
			const result = response.ok ? await response.json() : null;
			return result?.ok && typeof result.unreadNotificationCount === 'number' ? result.unreadNotificationCount : null;
		} catch {
			return null;
		}
	}

	async function showUnreadNotificationCount(count: Promise<number | null>, scope: string, generation: number) {
		const request = ++notificationCountRequest;
		notificationCountLoading = true;
		const value = await count.catch(() => null);
		if (!isCurrentNotificationRequest(scope, generation) || request !== notificationCountRequest) return;
		notificationCountLoading = false;
		notificationCountFailed = value === null;
		if (value !== null) localUnreadCount = value;
	}

	function reloadUnreadNotificationCount(segment: string, scope: string, generation: number) {
		void showUnreadNotificationCount(fetchUnreadNotificationCount(segment), scope, generation);
	}

	async function loadNotifications() {
		if (notificationsLoaded || notificationsLoading) return;
		const scope = notificationScope;
		const generation = notificationGeneration;
		const segment = orgUrlSegment;
		notificationsLoading = true;
		notificationsLoadFailed = false;
		try {
			const response = await fetch(`/org/${segment}/api/notifications`);
			if (!response.ok) throw new Error('Could not load notifications');
			const result = await response.json();
			if (isCurrentNotificationRequest(scope, generation)) {
				notifications = result;
				notificationsLoaded = true;
			}
		} catch {
			if (isCurrentNotificationRequest(scope, generation)) {
				notificationsLoadFailed = true;
				toastStore.error('Could not load notifications. Reopen the bell to retry.');
			}
		} finally {
			if (isCurrentNotificationRequest(scope, generation)) notificationsLoading = false;
		}
	}

	async function markAllNotificationsRead() {
		if (notificationsWriting || !notificationsLoaded) return;
		const scope = notificationScope;
		const generation = notificationGeneration;
		const segment = orgUrlSegment;
		const previousNotifications = notifications;
		const previousCount = localUnreadCount;
		notificationsWriting = true;
		++notificationCountRequest;
		notificationCountLoading = false;
		const clearedPending = [...pendingDeletes]
			.filter(([, item]) => countsHere(item))
			.map(([id, item]) => ({ id, item, cleared: { ...item, unread: false } }));
		for (const { id, cleared } of clearedPending) pendingDeletes.set(id, cleared);
		notifications = notifications.map((notification) => ({ ...notification, read: true }));
		localUnreadCount = 0;
		try {
			const response = await fetch(`/org/${segment}/api/notifications`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ markAllRead: true })
			});
			if (!response.ok) throw new Error('Could not mark notifications read');
			if (isCurrentNotificationRequest(scope, generation)) void invalidate(ACCOUNT_NOTIFICATIONS_DEPENDENCY, true);
		} catch {
			for (const { id, item, cleared } of clearedPending) {
				if (pendingDeletes.get(id) === cleared) pendingDeletes.set(id, item);
			}
			if (isCurrentNotificationRequest(scope, generation)) {
				notifications = previousNotifications;
				localUnreadCount = previousCount;
				toastStore.error('Could not mark notifications read. Try again.');
				reloadUnreadNotificationCount(segment, scope, generation);
			}
		} finally {
			if (isCurrentNotificationRequest(scope, generation)) notificationsWriting = false;
		}
	}

	async function openNotification(notification: Notification) {
		if (notificationsWriting) return;
		const scope = notificationScope;
		const generation = notificationGeneration;
		const segment = orgUrlSegment;
		notificationsOpen = false;

		if (isCurrentNotificationRequest(scope, generation) && notification.link) {
			void goto(resolve(notificationHref(notification.link, segment) as '/'));
		}

		if (!notification.read) {
			const previousCount = localUnreadCount;
			const countWasLoading = notificationCountLoading;
			notificationsWriting = true;
			++notificationCountRequest;
			notificationCountLoading = false;
			notification.read = true;
			localUnreadCount = Math.max(0, localUnreadCount - 1);
			try {
				const response = await fetch(`/org/${segment}/api/notifications`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ id: notification.id })
				});
				if (!response.ok) throw new Error('Could not mark notification read');
				if (isCurrentNotificationRequest(scope, generation)) void invalidate(ACCOUNT_NOTIFICATIONS_DEPENDENCY, true);
			} catch {
				if (isCurrentNotificationRequest(scope, generation)) {
					notification.read = false;
					if (previousCount > 0) localUnreadCount += 1;
					reloadUnreadNotificationCount(segment, scope, generation);
					toastStore.error('Could not mark notification read. Reopen the bell to retry.');
				}
			} finally {
				if (isCurrentNotificationRequest(scope, generation)) {
					notificationsWriting = false;
					if (countWasLoading) reloadUnreadNotificationCount(segment, scope, generation);
				}
			}
		}
	}

	async function deleteNotification(notification: Notification, event: Event) {
		const segment = orgUrlSegment;
		const menu = (event.currentTarget as HTMLElement).closest('[data-slot="dropdown-menu-content"]');
		const index = shownNotifications.findIndex((item) => item.id === notification.id);
		pendingDeletes.set(notification.id, {
			userId: notification.user_id,
			orgId: notification.organization_id,
			unread: !notification.read,
			segment
		});
		toastStore.undoable(
			'Notification deleted',
			() => pendingDeletes.delete(notification.id),
			() => void sendNotificationDelete(notification.id)
		);
		await tick();
		const rows = menu?.querySelectorAll<HTMLElement>('[data-notification-open]');
		const next = rows?.[Math.min(index, rows.length - 1)] ?? menu?.querySelector<HTMLElement>('[data-view-all]');
		next?.focus();
	}

	$effect(() => {
		const settle = (deleted: PendingDelete) => {
			if (!countsHere(deleted)) return;
			if (deleted.unread) localUnreadCount = Math.max(0, localUnreadCount - 1);
			reloadUnreadNotificationCount(orgUrlSegment, notificationScope, notificationGeneration);
		};
		deleteListeners.add(settle);
		return () => deleteListeners.delete(settle);
	});

	export function refreshNotifications() {
		const scope = notificationScope;
		const generation = ++notificationGeneration;
		notifications = [];
		notificationsLoaded = false;
		notificationsLoading = false;
		notificationsWriting = false;
		notificationsLoadFailed = false;
		reloadUnreadNotificationCount(orgUrlSegment, scope, generation);
		if (notificationsOpen) void loadNotifications();
	}

	$effect(() => {
		void notificationScope;
		++orgSwitcherGeneration;
		orgSwitcherOrgs = [];
		orgSwitcherLoaded = false;
		orgSwitcherLoading = false;
		orgSwitcherLoadFailed = false;
		orgSwitcherOpen = false;
		return () => {
			++orgSwitcherGeneration;
		};
	});

	$effect(() => {
		const scope = notificationScope;
		const generation = ++notificationGeneration;
		notifications = [];
		notificationsLoaded = false;
		notificationsLoading = false;
		notificationsWriting = false;
		notificationsLoadFailed = false;
		notificationCountFailed = false;
		notificationsOpen = false;
		localUnreadCount = 0;
		return () => {
			++notificationGeneration;
		};
	});

	$effect(() => {
		const count = unreadNotificationCount;
		untrack(() => void showUnreadNotificationCount(count, notificationScope, notificationGeneration));
	});

	$effect(() => {
		if (!navigating.to) {
			navigationProgressVisible = false;
			return;
		}
		const timer = setTimeout(() => (navigationProgressVisible = true), 150);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (!isMobile.current) moreOpen = false;
	});

	function openMore() {
		orgSwitcherOpen = false;
		moreOpen = true;
	}

	$effect(() => {
		if (orgSwitcherOpen)
			untrack(() => {
				void loadOrgSwitcherOrgs();
			});
	});

	$effect.pre(() => {
		if (notificationsOpen) {
			untrack(() => {
				void loadNotifications();
				if (notificationCountFailed)
					reloadUnreadNotificationCount(orgUrlSegment, notificationScope, notificationGeneration);
			});
		}
	});
</script>

<Tooltip.Provider>
	<a
		href="#main-content"
		class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:max-md:top-[calc(--spacing(3)+var(--safe-top))] focus:left-[calc(--spacing(4)+var(--safe-left)+var(--nav-rail-width))] focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:shadow-md"
		>Skip to main content</a
	>
	{#if navigationProgressVisible}
		<div
			role="progressbar"
			aria-label="Loading page"
			class="fixed inset-x-0 top-0 z-50 h-0.5 animate-pulse bg-primary max-md:top-(--safe-top) motion-reduce:animate-none"
		></div>
	{/if}
	<Sidebar.Provider
		bind:open={sidebarIsOpen}
		class="below-banner min-h-0 overflow-hidden max-md:mt-0 max-md:h-auto max-md:max-h-none max-md:flex-1 max-md:overflow-x-clip max-md:overflow-y-visible"
	>
		{#if !isMobile.current}
			<Sidebar.Root collapsible="icon" variant="inset">
				<Sidebar.Header>
					<Sidebar.Menu>
						<Sidebar.MenuItem>
							<DropdownMenu.Root bind:open={orgSwitcherOpen}>
								<DropdownMenu.Trigger>
									{#snippet child({ props })}
										<Sidebar.MenuButton {...props} size="lg" tooltipContent="Switch unit" aria-label="Switch unit">
											<span
												class="flex aspect-square size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-accent text-xs font-semibold text-sidebar-accent-foreground"
											>
												{getInitials(activeOrg.name)}
											</span>
											<span class="grid flex-1 text-left text-sm leading-tight">
												<span class="truncate font-medium">{activeOrg.name}</span>
												<span class="truncate text-xs">{activeOrg.role}</span>
											</span>
											<ChevronsUpDownIcon class="ms-auto" />
										</Sidebar.MenuButton>
									{/snippet}
								</DropdownMenu.Trigger>
								<DropdownMenu.Content class="w-72" side="right" align="start">
									<DropdownMenu.Label>Units</DropdownMenu.Label>
									<DropdownMenu.Group>
										{#each visibleOrgs as org (org.id)}
											<DropdownMenu.Item
												onclick={() => switchOrg(org.id, org.urlSegment)}
												disabled={org.id === orgId && !isMultiOrg}
											>
												<span
													class="flex aspect-square size-8 shrink-0 items-center justify-center rounded-md border bg-muted text-xs font-semibold"
												>
													{getInitials(org.name)}
												</span>
												<span class="grid min-w-0 flex-1">
													<span class="truncate font-medium">{org.name}</span>
													<span class="truncate text-xs text-muted-foreground">{org.role}</span>
												</span>
												{#if org.id === orgId}
													<Check class="ms-auto size-4 text-primary" />
												{/if}
											</DropdownMenu.Item>
										{/each}
										{#if orgSwitcherLoadFailed}
											<DropdownMenu.Item disabled>Could not load units. Reopen to retry.</DropdownMenu.Item>
										{/if}
										{#if orgSwitcherOpen && orgSwitcherLoading}
											<DropdownMenu.Item disabled>Loading units...</DropdownMenu.Item>
										{/if}
									</DropdownMenu.Group>
									{#if canAccessOrganizationSettings}
										<DropdownMenu.Separator />
										<DropdownMenu.Item onclick={() => goto(resolve(`/org/${orgUrlSegment}/settings/overview` as '/'))}>
											<Settings />
											Unit settings
										</DropdownMenu.Item>
									{/if}
									{#if isMultiOrg}
										{#if !canAccessOrganizationSettings}
											<DropdownMenu.Separator />
										{/if}
										<DropdownMenu.Item onclick={() => goto(resolve('/dashboard?show=all'))}>
											<Building2 />
											Manage Units
										</DropdownMenu.Item>
									{/if}
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						</Sidebar.MenuItem>
					</Sidebar.Menu>
				</Sidebar.Header>

				<Sidebar.Content>
					<Sidebar.Group>
						<Sidebar.GroupLabel>Navigation</Sidebar.GroupLabel>
						<Sidebar.GroupContent>
							<AppShellNavigation {navItems} pathname={pendingPathname} />
						</Sidebar.GroupContent>
					</Sidebar.Group>
				</Sidebar.Content>

				<Sidebar.Footer>
					<Sidebar.Menu>
						{#if canAccessOrganizationSettings}
							<Sidebar.MenuItem>
								<Sidebar.MenuButton isActive={inSettings(pendingPathname)} tooltipContent="Unit settings">
									{#snippet child({ props })}
										<a
											{...props}
											href={resolve(`/org/${orgUrlSegment}/settings/overview` as '/')}
											aria-current={inSettings(pendingPathname) ? 'page' : undefined}
										>
											<Settings />
											<span>Unit settings</span>
										</a>
									{/snippet}
								</Sidebar.MenuButton>
							</Sidebar.MenuItem>
						{/if}
						<Sidebar.MenuItem>
							<DropdownMenu.Root>
								<DropdownMenu.Trigger>
									{#snippet child({ props })}
										<Sidebar.MenuButton
											{...props}
											size="lg"
											isActive={inAccount}
											tooltipContent={signedInAs.name}
											aria-label={`${signedInAs.name}, account menu`}
										>
											<span
												class="hidden aspect-square size-8 items-center justify-center rounded-md border border-sidebar-border bg-sidebar-accent text-xs font-medium sidebar-icon:flex"
												aria-hidden="true"
											>
												{signedInAs.initials}
											</span>
											<span class="grid flex-1 gap-0.5 text-left leading-tight">
												<span class="truncate text-sm font-medium">{signedInAs.name}</span>
												<span class="truncate font-mono text-xs tracking-wider text-sidebar-foreground/70"
													>Your account</span
												>
											</span>
										</Sidebar.MenuButton>
									{/snippet}
								</DropdownMenu.Trigger>
								<DropdownMenu.Content class="w-64" side="right" align="end">
									<DropdownMenu.Label>
										<span class="grid gap-0.5">
											<span class="truncate text-sm font-medium text-foreground" title={signedInAs.name}
												>{signedInAs.name}</span
											>
											{#if account.email && account.email !== signedInAs.name}
												<span class="truncate font-normal" title={account.email}>{account.email}</span>
											{/if}
											<span class="truncate font-normal">{MEMBERSHIP_ROLE_LABELS[userRole]} · {orgName}</span>
										</span>
									</DropdownMenu.Label>
									<DropdownMenu.Separator />
									<DropdownMenu.Group>
										<DropdownMenu.Item>
											{#snippet child({ props })}
												<a {...props} href={resolve(`/org/${orgUrlSegment}/account/profile` as '/')}>
													<CircleUser />
													Account
												</a>
											{/snippet}
										</DropdownMenu.Item>
										{#if account.hasTwoFactor === false}
											<DropdownMenu.Item class="items-start">
												{#snippet child({ props })}
													<a {...props} href={mfaSetupHref(orgUrlSegment)}>
														<ShieldCheck class="mt-0.5" />
														<span class="grid gap-0.5">
															Turn on two-factor
															<span class="text-xs text-muted-foreground">A code from your phone at sign-in</span>
														</span>
													</a>
												{/snippet}
											</DropdownMenu.Item>
										{/if}
									</DropdownMenu.Group>
									{#if onWhatsNew || onFeedback}
										<DropdownMenu.Separator />
										<DropdownMenu.Group>
											{#if onWhatsNew}
												<DropdownMenu.Item onclick={onWhatsNew}>
													<Megaphone />
													What's new
												</DropdownMenu.Item>
											{/if}
											{#if onFeedback}
												<DropdownMenu.Item onclick={onFeedback}>
													<MessageSquareText />
													Send feedback
												</DropdownMenu.Item>
											{/if}
										</DropdownMenu.Group>
									{/if}
									<DropdownMenu.Separator />
									<form method="POST" action={resolve('/auth/logout')}>
										<DropdownMenu.Item variant="destructive" onclick={submitLogout}>
											<LogOut />
											Sign out
										</DropdownMenu.Item>
									</form>
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						</Sidebar.MenuItem>
					</Sidebar.Menu>
				</Sidebar.Footer>
				<Sidebar.Rail />
			</Sidebar.Root>
		{/if}

		<Sidebar.Inset class="overflow-hidden max-md:overflow-x-clip max-md:overflow-y-visible">
			<header
				data-pinned-header
				class="sticky top-0 z-10 flex h-(--header-height) min-w-0 shrink-0 items-center gap-2 border-b bg-background px-4 max-md:h-[calc(var(--header-height)+var(--safe-top))] max-md:pt-safe pointer-coarse:max-sm:gap-1 pointer-coarse:max-sm:px-2 short-touch:gap-1 short-touch:px-2"
				data-print-chrome
			>
				<Sidebar.Trigger class="max-md:hidden" />
				<Separator orientation="vertical" class="h-4 max-md:hidden" />
				<Breadcrumb.Root class="min-w-0 flex-1 max-md:hidden" aria-label="Current section">
					<Breadcrumb.List class="flex-nowrap overflow-hidden">
						{#each breadcrumbs as crumb, index (`${crumb.label}:${index}`)}
							<Breadcrumb.Item
								class={crumbPosition(index, breadcrumbs.length) === 'last'
									? 'max-w-3/5 shrink-0 pointer-coarse:min-w-0 pointer-coarse:shrink pointer-coarse:max-sm:max-w-full'
									: [
											crumbPosition(index, breadcrumbs.length) === 'first' ? 'min-w-10 shrink-100' : 'min-w-0',
											'pointer-coarse:shrink-9999',
											index < breadcrumbs.length - 1 && 'pointer-coarse:max-sm:hidden'
										]}
							>
								{#if crumb.href && index < breadcrumbs.length - 1}
									<Breadcrumb.Link href={resolve(crumb.href as '/')} class="truncate">
										{crumb.label}
									</Breadcrumb.Link>
								{:else}
									<Breadcrumb.Page class="truncate">{crumb.label}</Breadcrumb.Page>
								{/if}
							</Breadcrumb.Item>
							{#if index < breadcrumbs.length - 1}
								<Breadcrumb.Separator class="shrink-0 pointer-coarse:max-sm:hidden" />
							{/if}
						{/each}
					</Breadcrumb.List>
				</Breadcrumb.Root>
				<PhonePageHeader {orgUrlSegment} />
				<div class="ml-auto flex items-center gap-1 pointer-coarse:max-sm:gap-0" data-header-actions>
					<div class="contents max-md:hidden">{@render actions?.('header')}</div>
					{#if canSearchPeople}
						<Button
							variant="outline"
							size="sm"
							onclick={openPersonSearch}
							class="pointer-coarse:min-w-11"
							aria-label="Find a person"
							aria-keyshortcuts="Meta+K Control+K"
						>
							<Search />
							<span class="hidden md:inline pointer-coarse:max-lg:hidden">Find a person</span>
						</Button>
					{/if}
					{#if onHelp}
						<Button
							variant="outline"
							size="sm"
							onclick={onHelp}
							class="max-md:hidden pointer-coarse:min-w-11"
							aria-label="Help"
							aria-expanded={helpOpen}
							data-help-trigger={isMobile.current ? undefined : ''}
						>
							<CircleHelp />
							<span class="hidden sm:inline pointer-coarse:max-lg:hidden">Help</span>
						</Button>
					{/if}
					{#if onFeedback}
						<Button
							variant="outline"
							size="sm"
							onclick={onFeedback}
							class="hidden md:inline-flex"
							aria-label="Send feedback"
						>
							Feedback
						</Button>
					{/if}
					<DropdownMenu.Root bind:open={notificationsOpen}>
						<DropdownMenu.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									variant="ghost"
									size="icon"
									class="relative"
									aria-label={shownUnreadCount > 0 ? `${shownUnreadCount} unread notifications` : 'Notifications'}
								>
									<Bell />
									{#if shownUnreadCount > 0}
										<span
											aria-hidden="true"
											data-testid="notification-count-badge"
											class="pointer-events-none absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-xs leading-none font-semibold text-primary-foreground tabular-nums ring-2 ring-background"
											>{shownUnreadCount > 9 ? '9+' : shownUnreadCount}</span
										>
									{/if}
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content
							class="w-80 max-md:max-h-[calc(var(--bits-dropdown-menu-content-available-height)-var(--safe-bottom))]"
							align="end"
						>
							<DropdownMenu.Label>
								<span class="flex items-center justify-between gap-3">
									<span>Notifications</span>
									{#if shownUnreadCount > 0}
										<Button
											variant="ghost"
											size="sm"
											onclick={markAllNotificationsRead}
											disabled={notificationsWriting || !notificationsLoaded}>Mark all read</Button
										>
									{/if}
								</span>
							</DropdownMenu.Label>
							<DropdownMenu.Separator />
							{#if notificationsLoading}
								<DropdownMenu.Item disabled>Loading notifications...</DropdownMenu.Item>
							{:else if notificationsLoadFailed}
								<DropdownMenu.Item disabled>Could not load notifications. Reopen to retry.</DropdownMenu.Item>
							{:else if shownNotifications.length === 0}
								<DropdownMenu.Item disabled>
									{notificationCountLoading
										? 'Loading notifications...'
										: notificationCountFailed
											? 'Could not load notifications. Reopen to retry.'
											: 'No notifications'}
								</DropdownMenu.Item>
							{:else}
								{#each shownNotifications as notification (notification.id)}
									<div class="flex items-start gap-0.5">
										<DropdownMenu.Item
											class="min-w-0 flex-1"
											data-notification-open
											onclick={() => openNotification(notification)}
											disabled={notificationsWriting}
										>
											<span class="grid min-w-0 gap-1">
												<span class="truncate font-medium">{notification.title}</span>
												{#if notification.message}
													<span class="line-clamp-2 text-xs text-muted-foreground">{notification.message}</span>
												{/if}
												<span class="text-xs text-muted-foreground">{formatRelativeDate(notification.created_at)}</span>
											</span>
										</DropdownMenu.Item>
										<DropdownMenu.Item
											variant="destructive"
											class="shrink-0"
											closeOnSelect={false}
											aria-label={`Delete notification: ${notification.title}`}
											onclick={(event) => deleteNotification(notification, event)}
											disabled={notificationsWriting}
										>
											<Trash2 aria-hidden="true" />
										</DropdownMenu.Item>
									</div>
								{/each}
							{/if}
							<DropdownMenu.Separator />
							<DropdownMenu.Item data-view-all>
								{#snippet child({ props })}
									<a {...props} href={resolve(`/org/${orgUrlSegment}/account/notifications` as '/')}>View all</a>
								{/snippet}
							</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
					<Tooltip.Root>
						<Tooltip.Trigger onclick={onToggleTheme}>
							{#snippet child({ props })}
								<Button {...props} variant="ghost" size="icon" class="max-md:hidden" aria-label="Toggle theme">
									{#if isDarkTheme}
										<Sun />
									{:else}
										<Moon />
									{/if}
								</Button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content>{isDarkTheme ? 'Light mode' : 'Dark mode'}</Tooltip.Content>
					</Tooltip.Root>
				</div>
			</header>

			<main
				id="main-content"
				tabindex="-1"
				class="min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-background pb-[calc(var(--safe-bottom)+var(--tab-bar-height))] outline-none has-data-bottom-inset:pb-(--tab-bar-height) max-md:isolate max-md:overflow-x-clip max-md:overflow-y-visible"
			>
				{@render banner?.()}
				{@render children?.()}
			</main>
		</Sidebar.Inset>
	</Sidebar.Provider>
	<PhoneTabBar {navItems} pathname={pendingPathname} {moreOpen} onMore={openMore} />
	{#if isMobile.current}
		<PhoneMoreSheet
			bind:open={moreOpen}
			bind:unitsOpen={orgSwitcherOpen}
			{navItems}
			pathname={pendingPathname}
			{orgId}
			currentUnit={activeOrg}
			units={visibleOrgs}
			unitsLoading={orgSwitcherLoading}
			unitsFailed={orgSwitcherLoadFailed}
			{isMultiOrg}
			onSwitchUnit={switchOrg}
			unitSettingsHref={canAccessOrganizationSettings ? `/org/${orgUrlSegment}/settings/overview` : null}
			signedInName={signedInAs.name}
			email={account.email}
			roleLine={`${MEMBERSHIP_ROLE_LABELS[userRole]} · ${orgName}`}
			accountHref={`/org/${orgUrlSegment}/account/profile`}
			twoFactorHref={account.hasTwoFactor === false ? mfaSetupHref(orgUrlSegment) : null}
			{onWhatsNew}
			{onFeedback}
			{onHelp}
			{onToggleTheme}
			{isDarkTheme}
			{actions}
		/>
	{/if}
	{#if canSearchPeople}
		<PersonSearchPalette {orgId} {orgUrlSegment} />
	{/if}
</Tooltip.Provider>
