<script lang="ts">
	import { personnelStubs } from './personnelStubs';

	let { lane }: { lane: unknown } = $props();

	const flow = {};
	personnelStubs.flow = flow;
	$effect(() => () => {
		if (personnelStubs.flow === flow) personnelStubs.flow = null;
	});

	$effect.pre(() => {
		personnelStubs.lane = lane;
	});
</script>
