<script lang="ts">
	import * as Accordion from '$lib/components/ui/accordion';
	import type { Snippet } from 'svelte';

	let {
		value = $bindable(''),
		ariaLabel = 'Finished packets',
		children
	}: {
		value?: string;
		ariaLabel?: string;
		children?: Snippet;
	} = $props();
</script>

<div class="overflow-hidden rounded-lg border border-border bg-card px-3.5 text-card-foreground">
	<Accordion.Root bind:value type="single" aria-label={ariaLabel} data-slot="onboarding-packet-list">
		{@render children?.()}
	</Accordion.Root>
</div>
