<script lang="ts">
	import type { Snippet } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { getAppShellContext } from '$features/app-shell';
	import {
		groupsStore,
		loadPersonnelModals,
		personnelStore,
		PersonnelPageContext,
		pinnedGroupsStore,
		rosterStore
	} from '$features/personnel';
	import type {
		PersonnelWorkspaceData,
		PersonnelWorkspaceResult,
		PersonnelWorkspaceRouteData
	} from '$features/personnel/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
	import { personnelWorkspaceLane } from '../../personnel/personnelWorkspaceLane';
	import SetupEditorLoadError from './SetupEditorLoadError.svelte';

	let {
		subject,
		children,
		loading
	}: {
		subject: string;
		children: Snippet<[PersonnelPageContext]>;
		loading: Snippet;
	} = $props();

	const org = getAppShellContext();
	const modals = new ModalRegistry();
	const streamed = $derived(page.data.personnel as PersonnelWorkspaceRouteData['personnel'] | undefined);

	function context(data: PersonnelWorkspaceData) {
		return new PersonnelPageContext(
			{
				orgId: page.data.orgId,
				asOf: page.data.asOf,
				orgName: page.data.orgName,
				pinnedGroups: data.pinnedGroups,
				rankCatalog: data.rankCatalog,
				personnel: data.personnel,
				lossWarningWindowDays: data.lossWarningWindowDays,
				awardTrackingAcknowledgedPersonnelIds: data.awardTrackingAcknowledgedPersonnelIds,
				disabledFeatures: page.data.disabledFeatures
			},
			modals,
			org,
			rosterStore,
			pinnedGroupsStore,
			undefined,
			groupsStore
		);
	}

	// A refresh after an import or an added person keeps the step on screen until the new roster arrives.
	const workspace = new LaneWorkspace<PersonnelWorkspaceResult>({
		source: () => streamed?.data,
		shell: () => page.data.shell,
		lane: personnelWorkspaceLane
	});
	const ctx = $derived(workspace.value && context(workspace.value.data));
	const stale = $derived(workspace.state.status === 'ready' && workspace.state.refresh === 'failed');

	// Groups and people added here change setup's counts, so the rail and Done page reread them once the write lands;
	// an added row shows before the server has it.
	const sizes = $derived(
		ctx && !personnelStore.busy && !groupsStore.busy
			? `${groupsStore.items.length}:${ctx.allActivePersonnel.length}`
			: null
	);
	let seen: string | null = null;
	$effect(() => {
		if (sizes === null) return;
		if (seen !== null && seen !== sizes) void invalidate('app:organization-setup');
		seen = sizes;
	});
</script>

{#if ctx}
	{#if stale}
		<SetupEditorLoadError subject={subject[0].toUpperCase() + subject.slice(1)} stale />
	{/if}
	{@render children(ctx)}
	{#await loadPersonnelModals() then { default: PersonnelModals }}
		<PersonnelModals {ctx} {modals} />
	{/await}
{:else if workspace.state.status === 'failed'}
	<SetupEditorLoadError subject={subject[0].toUpperCase() + subject.slice(1)} />
{:else if workspace.state.status === 'restricted'}
	<p class="text-sm leading-5 text-muted-foreground">
		Your access does not include the roster, so this step is read only.
	</p>
{:else}
	{@render loading()}
{/if}
