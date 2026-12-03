<script lang="ts">
	import { untrack } from 'svelte';
	import { afterNavigate, invalidate } from '$app/navigation';
	import {
		criticalTasksWorkspaceLane,
		personnelIctCompletionsStore,
		setCriticalTasksWorkspace,
		takeCriticalTasksWorkspaceRefresh
	} from '$features/critical-tasks';
	import CriticalTasksMatrixSkeleton from '$features/critical-tasks/components/CriticalTasksMatrixSkeleton.svelte';
	import type { CriticalTasksWorkspaceResult } from '$features/critical-tasks/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../../LaneWorkspaceRegion.svelte';

	let { children, data } = $props();

	afterNavigate(() => {
		if (takeCriticalTasksWorkspaceRefresh()) void invalidate('app:critical-tasks-data');
	});

	// An import that started against the workspace being replaced must not report its rows as saved here.
	$effect(() => {
		void data.criticalTasks?.data;
		untrack(() => personnelIctCompletionsStore.invalidateImports());
	});

	const workspace = new LaneWorkspace<CriticalTasksWorkspaceResult>({
		source: () => data.criticalTasks?.data,
		shell: () => data.shell,
		lane: criticalTasksWorkspaceLane
	});
	setCriticalTasksWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Critical Tasks" access="criticalTasks">
	{#snippet skeleton()}
		<CriticalTasksMatrixSkeleton toolbar />
	{/snippet}
	{@render children()}
</LaneWorkspaceRegion>
