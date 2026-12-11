<script lang="ts">
	import * as Accordion from '$lib/components/ui/accordion';
	import type { Snippet } from 'svelte';

	let {
		value,
		children
	}: {
		value: string;
		children?: Snippet;
	} = $props();
</script>

<Accordion.Item {value} data-slot="onboarding-packet-item">
	{@render children?.()}
</Accordion.Item>
