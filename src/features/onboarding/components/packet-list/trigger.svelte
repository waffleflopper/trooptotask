<script lang="ts">
	import * as Accordion from '$lib/components/ui/accordion';
	import type { Snippet } from 'svelte';

	let {
		children
	}: {
		children?: Snippet;
	} = $props();
</script>

<Accordion.Trigger level={3} data-slot="onboarding-packet-trigger" class="items-center">
	{@render children?.()}
</Accordion.Trigger>
