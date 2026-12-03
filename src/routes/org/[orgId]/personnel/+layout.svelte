<script lang="ts">
	import { setPersonnelWorkspace } from '$features/personnel';
	import type { PersonnelWorkspaceResult } from '$features/personnel/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../LaneWorkspaceRegion.svelte';
	import { personnelWorkspaceLane } from './personnelWorkspaceLane';

	let { children, data } = $props();
	const workspace = new LaneWorkspace<PersonnelWorkspaceResult>({
		source: () => data.personnel?.data,
		shell: () => data.shell,
		lane: personnelWorkspaceLane
	});
	setPersonnelWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Personnel" restrictedLane="personnel">
	{@render children()}
</LaneWorkspaceRegion>
