<script lang="ts">
	import { setTrainingWorkspace, trainingWorkspaceLane } from '$features/training';
	import type { TrainingWorkspaceResult } from '$features/training/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../../LaneWorkspaceRegion.svelte';

	let { children, data } = $props();
	const workspace = new LaneWorkspace<TrainingWorkspaceResult>({
		source: () => data.training?.data,
		shell: () => data.shell,
		lane: trainingWorkspaceLane
	});
	setTrainingWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Training" restrictedLane="training">
	{@render children()}
</LaneWorkspaceRegion>
