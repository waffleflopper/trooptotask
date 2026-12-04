<script lang="ts">
	import { page } from '$app/state';
	import OrganizationError from '../+error.svelte';
	import WorkspaceAccessRestricted from '../WorkspaceAccessRestricted.svelte';
	import WorkspaceLoadError from '../WorkspaceLoadError.svelte';
</script>

{#if page.status >= 500}
	<WorkspaceLoadError subject="Critical Tasks" />
{:else if page.status === 403}
	<WorkspaceAccessRestricted lane="criticalTasks" level="view" />
{:else}
	<OrganizationError />
{/if}
