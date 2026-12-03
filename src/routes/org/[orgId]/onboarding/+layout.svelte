<script lang="ts">
	import { onboardingWorkspaceLane, setOnboardingWorkspace } from '$features/onboarding';
	import type { OnboardingWorkspaceResult } from '$features/onboarding/contracts';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../LaneWorkspaceRegion.svelte';

	let { children, data } = $props();
	const workspace = new LaneWorkspace<OnboardingWorkspaceResult>({
		source: () => data.onboarding?.data,
		shell: () => data.shell,
		lane: onboardingWorkspaceLane
	});
	setOnboardingWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Onboarding">
	{@render children()}
</LaneWorkspaceRegion>
