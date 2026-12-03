<script lang="ts">
	import { Spinner } from '$lib/components/ui/spinner';
	import { getAppShellContext } from '$features/app-shell';
	import IctPersonnelDetailPage from '$features/critical-tasks/components/IctPersonnelDetailPage.svelte';
	import { getCriticalTasksWorkspace, ictTasksStore, personnelIctCompletionsStore } from '$features/critical-tasks';

	let { data } = $props();
	const org = getAppShellContext();
	const workspace = getCriticalTasksWorkspace();

	const storesHydratedForOrg = $derived(
		ictTasksStore.orgId === org.orgId && personnelIctCompletionsStore.orgId === org.orgId
	);
	const loading = $derived(!storesHydratedForOrg);
</script>

{#if loading}
	<section
		class="flex items-center justify-center gap-2 p-6 text-muted-foreground"
		aria-live="polite"
		role="status"
		aria-label="Loading critical task record"
	>
		<Spinner />
		<p>Loading critical task record...</p>
	</section>
{:else}
	<IctPersonnelDetailPage {org} {data} settings={workspace.value?.data.settings} />
{/if}
