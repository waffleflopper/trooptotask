<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button';
	import * as Empty from '$lib/components/ui/empty';
	import WorkspaceAccessRestricted from './WorkspaceAccessRestricted.svelte';
</script>

<svelte:head>
	{#if page.status !== 403}
		<title>Error {page.status} - Troop to Task</title>
	{/if}
</svelte:head>

{#if page.status === 403}
	<WorkspaceAccessRestricted />
{:else}
	<Empty.Root class="min-h-96">
		<Empty.Header>
			<h1 class="text-display leading-none font-bold text-accent">{page.status}</h1>
			<Empty.Description>
				{#if page.status === 404}
					Page not found. The page you're looking for doesn't exist or has been moved.
				{:else}
					Something went wrong. Please try again.
				{/if}
			</Empty.Description>
		</Empty.Header>
		<Empty.Content class="flex-row flex-wrap justify-center">
			{#if page.status >= 500}
				<Button variant="outline" onclick={() => window.location.reload()}>Try again</Button>
			{/if}
			<Button href="/org/{page.params.orgId}">Back to Dashboard</Button>
		</Empty.Content>
	</Empty.Root>
{/if}
