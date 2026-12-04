<script lang="ts">
	import Layout from '../+layout.svelte';
	import Page from './+page.svelte';
	import CalendarNeedProbe from '$features/calendar/test-support/CalendarNeedProbe.svelte';
	import type { CalendarCoverage } from '$features/calendar/utils/calendarRange';

	let { data, need }: { data: never; need?: CalendarCoverage } = $props();
</script>

<Layout {data}>
	<Page {data} />
	{#if need}
		<CalendarNeedProbe coverage={need} />
	{/if}
</Layout>
