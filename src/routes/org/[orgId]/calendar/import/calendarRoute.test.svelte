<script lang="ts">
	import Layout from '../+layout.svelte';
	import Page from './+page.svelte';
	import CalendarNeedProbe from '$features/calendar/test-support/CalendarNeedProbe.svelte';
	import type { ComponentProps } from 'svelte';

	let { data, need }: { data: never; need?: ComponentProps<typeof CalendarNeedProbe>['coverage'] } = $props();
</script>

<Layout {data}>
	<Page {data} />
	{#if need}
		<CalendarNeedProbe coverage={need} />
	{/if}
</Layout>
