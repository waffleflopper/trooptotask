<script lang="ts">
	import type { Snippet } from 'svelte';
	import Layout from './+layout.svelte';
	import WorkspaceSettings from './criticalTasksWorkspaceSettings.test-support.svelte';

	let { data, children }: { data: unknown; children: Snippet } = $props();
</script>

<Layout data={data as never}><WorkspaceSettings />{@render children()}</Layout>
