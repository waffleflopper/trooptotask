<script lang="ts">
	import { dashboardWorkspaceLane, setDashboardWorkspace } from '$features/dashboard';
	import type { DashboardWorkspaceResult } from '$features/dashboard/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../LaneWorkspaceRegion.svelte';

	let { children, data } = $props();
	const workspace = new LaneWorkspace<DashboardWorkspaceResult>({
		source: () => data.dashboard?.data,
		shell: () => data.shell,
		lane: dashboardWorkspaceLane
	});
	setDashboardWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Dashboard">
	{@render children()}
</LaneWorkspaceRegion>
