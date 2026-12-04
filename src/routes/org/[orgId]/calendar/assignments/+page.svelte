<script lang="ts">
	import { getAppShellContext } from '$features/app-shell';
	import AssignmentPlannerPage from '$features/calendar/components/AssignmentPlannerPage.svelte';
	import { getCalendarWorkspace } from '$features/calendar/calendarWorkspaceLane';
	import WorkspaceLoadError from '../../WorkspaceLoadError.svelte';

	let { data } = $props();
	const org = getAppShellContext();
	const workspace = getCalendarWorkspace();

	const pageData = $derived.by(() => ({
		orgId: data.shell.org.id,
		orgName: data.shell.org.name,
		calendar: workspace.value ? { data: workspace.value.data } : undefined
	}));
</script>

<svelte:head>
	<title>Duty planner - Troop to Task</title>
</svelte:head>

<AssignmentPlannerPage {org} data={pageData}>
	{#snippet staleRefreshAlert()}
		<WorkspaceLoadError subject="Calendar" stale />
	{/snippet}
</AssignmentPlannerPage>
