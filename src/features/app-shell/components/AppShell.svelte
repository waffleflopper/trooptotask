<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, type Snippet } from 'svelte';
	import { browser } from '$app/env';
	import { getBrowserLocalStorage } from '$lib/web/browserStorage';
	import { endOrganizationLifetime, onWriteConfirmedAfterLifetime } from '$lib/stores/core';
	import { toastStore } from '$lib/stores/toast.svelte';
	import AccountPreferencesProvider from '$features/identity/AccountPreferencesProvider.svelte';
	import { AnnouncementBanner } from '$features/notifications';
	import BannerStack from './BannerStack.svelte';
	import AppShellHeader from './AppShellHeader.svelte';
	import HelpDrawerHost from './HelpDrawerHost.svelte';
	import { closeHelp, keepHelpState, openHelp, openHelpGuide, showHelpList } from '../helpNavigation';
	import { visibleUrl } from '$lib/utils/visibleUrl';
	import { helpRouteKey, readHelpView, type HelpViewer } from '$features/help/contracts';
	import { createAppShellContext, setAppShellContext } from '../appShellContext';
	import type { PendingErrorReference } from '$lib/stores/errorReportLedger';
	import type { ReadyAppShell } from '../contracts';

	let {
		shell,
		unreadNotificationCount,
		children,
		feedback,
		headerActions,
		onToggleTheme,
		isDarkTheme,
		sidebarOpen = true
	}: {
		shell: ReadyAppShell;
		unreadNotificationCount: Promise<number | null>;
		sidebarOpen?: boolean;
		onToggleTheme: () => void;
		isDarkTheme: boolean;
		children: Snippet;
		headerActions?: Snippet<[placement: 'header' | 'menu']>;
		feedback: Snippet<
			[
				{
					onClose: () => void;
					orgId: string;
					orgName: string;
					pageUrl: string;
					errorReference?: PendingErrorReference;
				}
			]
		>;
	} = $props();
	let showFeedback = $state(false);
	let feedbackPageUrl = $state('');
	let feedbackErrorReference = $state<PendingErrorReference>();
	let feedbackOpening = $state(0);
	let showWhatsNew = $state(false);
	let hasAutoShownWhatsNew = false;
	const newestWhatsNewId = $derived(shell.whatsNew[0]?.id);
	const whatsNewStorageKey = $derived(`changelog-last-seen-${shell.user.id}`);
	let header = $state<AppShellHeader>();
	const helpUrl = $derived(visibleUrl());
	const helpView = $derived(readHelpView(page.state, helpUrl));
	$effect(keepHelpState);
	const helpViewer = $derived<HelpViewer>({
		role: shell.member.role,
		capabilityMap: shell.member.capabilityMap,
		scopeKind: shell.member.scopeSet.kind,
		disabledFeatures: shell.org.disabledFeatures
	});
	setAppShellContext(
		createAppShellContext(() => shell, {
			autoShowWhatsNew,
			refreshNotifications: () => header?.refreshNotifications()
		})
	);
	$effect(() => endOrganizationLifetime);
	const CONFIRMED_AFTER_SWITCH_TOAST_MS = 5000;
	$effect(() => {
		let lastToldAt = -Infinity;
		return onWriteConfirmedAfterLifetime(() => {
			const now = Date.now();
			if (now - lastToldAt < CONFIRMED_AFTER_SWITCH_TOAST_MS) return;
			lastToldAt = now;
			toastStore.success('Saved what you changed before switching Unit.', CONFIRMED_AFTER_SWITCH_TOAST_MS);
		});
	});

	function autoShowWhatsNew() {
		if (!browser || hasAutoShownWhatsNew || !newestWhatsNewId) return;
		const lastSeenId = readStorage(whatsNewStorageKey);
		if (lastSeenId === undefined || lastSeenId === newestWhatsNewId) return;
		hasAutoShownWhatsNew = true;
		showWhatsNew = true;
	}
	function openWhatsNew() {
		showWhatsNew = true;
	}
	function openFeedback() {
		feedbackPageUrl = page.url.pathname;
		feedbackErrorReference = undefined;
		feedbackOpening += 1;
		showFeedback = true;
	}
	export function reportError(reference: PendingErrorReference) {
		feedbackPageUrl = page.url.pathname;
		feedbackErrorReference = reference;
		feedbackOpening += 1;
		showFeedback = true;
	}
	function closeWhatsNew() {
		showWhatsNew = false;
		if (!browser || !newestWhatsNewId) return;
		writeStorage(whatsNewStorageKey, newestWhatsNewId);
	}
	function readStorage(key: string): string | null | undefined {
		try {
			return getBrowserLocalStorage()?.getItem(key);
		} catch {
			return undefined;
		}
	}
	function writeStorage(key: string, value: string): void {
		try {
			getBrowserLocalStorage()?.setItem(key, value);
		} catch {
			return undefined;
		}
	}
	const FOCUS_REFRESH_AWAY_MS = 60_000;
	const REFRESH_AFTER_ABSENCE_MS = 90_000;

	onMount(() => {
		let blurredAt = 0;
		let lastRefreshAt = Date.now();
		let debounceTimer: ReturnType<typeof setTimeout>;

		const handleBlur = () => {
			blurredAt = Date.now();
			clearTimeout(debounceTimer);
		};

		const handleFocus = () => {
			if (!blurredAt) return;

			const now = Date.now();
			const awayMs = now - blurredAt;
			blurredAt = 0;

			if (awayMs < FOCUS_REFRESH_AWAY_MS) return;
			if (now - lastRefreshAt < REFRESH_AFTER_ABSENCE_MS) return;

			clearTimeout(debounceTimer);
			debounceTimer = setTimeout(() => {
				lastRefreshAt = Date.now();
				void invalidate('app:org-core', true);
			}, 750);
		};

		window.addEventListener('blur', handleBlur);
		window.addEventListener('focus', handleFocus);
		return () => {
			clearTimeout(debounceTimer);
			window.removeEventListener('blur', handleBlur);
			window.removeEventListener('focus', handleFocus);
		};
	});
</script>

<AppShellHeader
	bind:this={header}
	orgId={shell.org.id}
	orgUrlSegment={shell.org.urlSegment}
	orgName={shell.org.name}
	userId={shell.user.id}
	userRole={shell.member.role}
	membershipId={shell.member.membershipId}
	capabilityMap={shell.member.capabilityMap}
	disabledFeatures={shell.org.disabledFeatures}
	account={shell.user}
	{unreadNotificationCount}
	{onToggleTheme}
	{isDarkTheme}
	onFeedback={openFeedback}
	onHelp={() => (helpView ? closeHelp() : openHelp())}
	helpOpen={helpView !== null}
	onWhatsNew={openWhatsNew}
	actions={headerActions}
	{sidebarOpen}
>
	{#snippet banner()}
		<BannerStack>
			{#if shell.announcements.length}
				<AnnouncementBanner accountId={shell.user.id} announcements={shell.announcements} />
			{/if}
		</BannerStack>
	{/snippet}
	<AccountPreferencesProvider userId={shell.user.id} orgId={shell.org.id} preferences={shell.preferences}>
		{@render children()}
	</AccountPreferencesProvider>
</AppShellHeader>
{#if showFeedback}
	{#key feedbackOpening}
		{@render feedback({
			onClose: () => (showFeedback = false),
			orgId: shell.org.id,
			orgName: shell.org.name,
			pageUrl: feedbackPageUrl,
			errorReference: feedbackErrorReference
		})}
	{/key}
{/if}
{#if helpView}
	<HelpDrawerHost
		viewer={helpViewer}
		routeKey={helpRouteKey(page.route.id)}
		orgUrlSegment={shell.org.urlSegment}
		url={helpUrl}
		guideId={helpView.guide}
		onOpenGuide={openHelpGuide}
		onShowList={showHelpList}
		onClose={closeHelp}
		onFeedback={openFeedback}
	/>
{/if}
{#if showWhatsNew}
	{#await import('./WhatsNewModal.svelte') then { default: WhatsNewModal }}
		<WhatsNewModal
			entries={shell.whatsNew}
			allEntriesHref={`/org/${shell.org.urlSegment}/whats-new`}
			onClose={closeWhatsNew}
		/>
	{/await}
{/if}
