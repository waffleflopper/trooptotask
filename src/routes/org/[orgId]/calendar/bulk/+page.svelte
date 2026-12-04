<script lang="ts">
	import { getAppShellContext } from '$features/app-shell';
	import BulkStatusPage from '$features/calendar/components/BulkStatusPage.svelte';
	import { getCalendarWorkspace } from '$features/calendar/calendarWorkspaceLane';
	import WorkspaceLoadError from '../../WorkspaceLoadError.svelte';

	let { data } = $props();
	const org = getAppShellContext();
	const workspace = getCalendarWorkspace();

	const pageData = $derived.by(() => ({
		orgId: data.shell.org.id,
		orgName: data.shell.org.name,
		disabledFeatures: data.shell.org.disabledFeatures,
		calendar: workspace.value ? { data: workspace.value.data } : undefined
	}));
</script>

<svelte:head>
	<title>Bulk Status Operations - Troop to Task</title>
</svelte:head>

<BulkStatusPage {org} data={pageData}>
	{#snippet staleRefreshAlert()}
		<WorkspaceLoadError subject="Calendar" stale />
	{/snippet}
</BulkStatusPage>
