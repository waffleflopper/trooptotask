<script lang="ts">
	import { untrack } from 'svelte';
	import { afterNavigate, invalidate } from '$app/navigation';
	import {
		criticalTasksWorkspaceLane,
		personnelIctCompletionsStore,
		setCriticalTasksWorkspace,
		takeArchivedCompletionsRefresh
	} from '$features/critical-tasks';
	import CriticalTasksMatrixSkeleton from '$features/critical-tasks/components/CriticalTasksMatrixSkeleton.svelte';
	import type { CriticalTasksWorkspaceResult } from '$features/critical-tasks/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../../LaneWorkspaceRegion.svelte';

	let { children, data } = $props();

	afterNavigate(() => {
		if (takeArchivedCompletionsRefresh()) void invalidate('app:critical-tasks-data');
	});

	const abandonImportsOf = (_replacedWorkspace: unknown) =>
		untrack(() => personnelIctCompletionsStore.invalidateImports());
	$effect(() => abandonImportsOf(data.criticalTasks?.data));

	const workspace = new LaneWorkspace<CriticalTasksWorkspaceResult>({
		source: () => data.criticalTasks?.data,
		shell: () => data.shell,
		lane: criticalTasksWorkspaceLane
	});
	setCriticalTasksWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Critical Tasks" restrictedLane="criticalTasks">
	{#snippet skeleton()}
		<CriticalTasksMatrixSkeleton toolbar />
	{/snippet}
	{@render children()}
</LaneWorkspaceRegion>
