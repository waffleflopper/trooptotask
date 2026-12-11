<script lang="ts">
	import * as Accordion from '$lib/components/ui/accordion';
	import type { Snippet } from 'svelte';

	let {
		children
	}: {
		children?: Snippet;
	} = $props();
</script>

<Accordion.Content data-slot="onboarding-packet-content">
	<div class="flex flex-col gap-6 pt-2 pb-2 md:flex-row md:gap-10">
		{@render children?.()}
	</div>
</Accordion.Content>
