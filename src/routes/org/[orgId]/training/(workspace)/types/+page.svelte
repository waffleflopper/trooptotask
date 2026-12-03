<script lang="ts">
	import { getTrainingWorkspace, trainingTypesStore } from '$features/training';
	import { getAppShellContext } from '$features/app-shell';
	import { rosterStore } from '$features/personnel';
	import TrainingTypesPage from '$features/training/components/TrainingTypesPage.svelte';

	let { data } = $props();
	const org = getAppShellContext();
	const workspace = getTrainingWorkspace();

	const storesHydratedForOrg = $derived(rosterStore.orgId === org.orgId && trainingTypesStore.orgId === org.orgId);
	const orgName = $derived(data.shell?.kind === 'ready' ? data.shell.org.name : '');
	const access = $derived(JSON.stringify([org.orgId, org.role, org.capabilityMap, org.scopeSet]));
</script>

<svelte:head>
	<title>Training Types - Troop to Task</title>
</svelte:head>

<!-- One page per access: a refresh updates it in place, and a change of access starts a new one. -->
{#key access}
	<TrainingTypesPage
		{org}
		{orgName}
		data={{ training: workspace.value && { data: workspace.value.data } }}
		loading={!workspace.value || !storesHydratedForOrg}
	/>
{/key}
