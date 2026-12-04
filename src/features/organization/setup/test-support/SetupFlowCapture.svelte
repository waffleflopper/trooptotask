<script lang="ts">
	import { untrack } from 'svelte';
	import SetupStepPage from '../SetupStepPage.svelte';
	import { SetupFlow, setSetupFlow, type SetupFlowSource } from '../setupFlow.svelte';

	let { source, onflow }: { source: SetupFlowSource; onflow: (flow: SetupFlow) => void } = $props();

	const flow = new SetupFlow(
		() => source,
		async () => {}
	);
	setSetupFlow(flow);
	untrack(() => onflow(flow));
</script>

<SetupStepPage />
