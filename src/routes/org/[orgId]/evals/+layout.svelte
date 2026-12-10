<script lang="ts">
	import { ratingSchemeWorkspaceLane, setRatingSchemeWorkspace } from '$features/rating-scheme';
	import type { RatingSchemeWorkspaceResult } from '$features/rating-scheme/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../LaneWorkspaceRegion.svelte';

	let { children, data } = $props();
	const workspace = new LaneWorkspace<RatingSchemeWorkspaceResult>({
		source: () => data.ratingScheme?.data,
		shell: () => data.shell,
		lane: ratingSchemeWorkspaceLane
	});
	setRatingSchemeWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Evaluations" restrictedLane="ratingScheme">
	{@render children()}
</LaneWorkspaceRegion>
