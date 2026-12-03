<script lang="ts">
	import PersonnelPageView from '$features/personnel/components/PersonnelPageView.svelte';
	import PersonnelRosterSkeleton from '$features/personnel/components/roster/PersonnelRosterSkeleton.svelte';
	import {
		rosterStore,
		pinnedGroupsStore,
		groupsStore,
		getPersonnelWorkspace,
		loadPersonnelModals,
		PersonnelPageContext,
		RosterSignals,
		type PersonnelPageData,
		type RosterPreferences
	} from '$features/personnel';
	import { PersonnelNextDays, PersonnelNextDaysSkeleton, type PersonnelCalendarWindow } from '$features/calendar';
	import { ROSTER_PEEK_DAYS } from '$features/personnel/contracts';
	import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
	import { getAppShellContext } from '$features/app-shell';
	import { getAccountPreferencesContext } from '$features/identity';
	import type { PersonnelWorkspaceData } from '$features/personnel/contracts';

	let { data } = $props();

	const workspace = getPersonnelWorkspace();

	const org = getAppShellContext();
	const preferences = getAccountPreferencesContext();
	const rosterPreferences: RosterPreferences = {
		get viewMode() {
			return preferences.value.roster.viewMode;
		},
		set viewMode(viewMode) {
			preferences.patch({ roster: { viewMode } });
		}
	};
	const modals = new ModalRegistry();
	const signals = new RosterSignals();

	$effect(() => {
		signals.observe(data.shell.org.id, data.asOf, data.rosterSignals);
	});

	function createPageData(workspaceData: PersonnelWorkspaceData): PersonnelPageData {
		return {
			orgId: data.shell.org.id,
			asOf: data.asOf,
			orgName: data.shell.org.name,
			pinnedGroups: workspaceData.pinnedGroups,
			rankCatalog: workspaceData.rankCatalog,
			personnel: workspaceData.personnel,
			lossWarningWindowDays: workspaceData.lossWarningWindowDays,
			awardTrackingAcknowledgedPersonnelIds: workspaceData.awardTrackingAcknowledgedPersonnelIds,
			disabledFeatures: data.shell.kind === 'ready' ? data.shell.org.disabledFeatures : []
		};
	}

	const PEEK_LEGEND_LINES = 2;

	function createContext(workspaceData: PersonnelWorkspaceData): PersonnelPageContext {
		return new PersonnelPageContext(
			createPageData(workspaceData),
			modals,
			org,
			rosterStore,
			pinnedGroupsStore,
			signals,
			groupsStore,
			undefined,
			rosterPreferences
		);
	}
</script>

{#snippet peekNextDays(calendar: PersonnelCalendarWindow | null)}
	{#if calendar}
		<PersonnelNextDays {calendar} legendLines={PEEK_LEGEND_LINES} />
	{:else}
		<PersonnelNextDaysSkeleton days={ROSTER_PEEK_DAYS} legendLines={PEEK_LEGEND_LINES} />
	{/if}
{/snippet}

{#key data.shell.org.id}
	{#if workspace.value}
		{@const ctx = createContext(workspace.value.data)}
		<PersonnelPageView {ctx} nextDays={peekNextDays} />
		{#await loadPersonnelModals() then { default: PersonnelModals }}
			<PersonnelModals {ctx} {modals} />
		{/await}
	{:else}
		<PersonnelRosterSkeleton />
	{/if}
{/key}
