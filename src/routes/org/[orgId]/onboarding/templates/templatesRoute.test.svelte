<script lang="ts">
	import Layout from '../+layout.svelte';
	import Page from './+page.svelte';

	let { data, open = true }: { data: never; open?: boolean } = $props();
</script>

<Layout {data}>
	{#if open}
		<Page {data} params={{ orgId: 'org-1' }} form={null} />
	{/if}
</Layout>
