<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button';
	import * as Empty from '$lib/components/ui/empty';

	const label = $derived(page.status >= 400 ? String(page.status) : 'Error');
	const retryable = $derived(page.status < 400 || page.status >= 500);
	const homeHref = $derived(
		page.data.shell ? `/org/${page.data.shell.org.urlSegment}` : page.data.viewer ? '/dashboard' : '/'
	);
</script>

<svelte:head>
	<title>{page.status >= 400 ? `Error ${page.status}` : 'Error'} - Troop to Task</title>
</svelte:head>

<main>
	<Empty.Root class="min-h-[60vh]">
		<Empty.Header>
			<h1 class="text-display leading-none font-bold text-accent">{label}</h1>
			<Empty.Description>
				{#if page.status === 404}
					Page not found. The page you're looking for doesn't exist or has been moved.
				{:else if page.status === 403}
					You don't have permission to view this page.
				{:else}
					Something went wrong. Please try again.
				{/if}
			</Empty.Description>
		</Empty.Header>
		<Empty.Content class="flex-row flex-wrap justify-center">
			{#if retryable}
				<Button variant="outline" onclick={() => window.location.reload()}>Try again</Button>
			{/if}
			<Button href={homeHref}>Go Home</Button>
		</Empty.Content>
	</Empty.Root>
</main>
