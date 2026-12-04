<script lang="ts" generics="T">
	import type { Snippet } from 'svelte';
	import type { PersonRegion } from '../../peopleTypes';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';

	interface Props {
		region: Promise<PersonRegion<T>>;
		label: string;
		skeleton: Snippet;
		children: Snippet<[T]>;
		onRetry: () => void;
		quietOnError?: boolean;
	}

	let { region, label, skeleton, children, onRetry, quietOnError = false }: Props = $props();
</script>

{#snippet failed(message: string)}
	<Alert.Root variant="destructive">
		<Alert.Description>{message}</Alert.Description>
		<Button class="mt-1 w-fit" variant="outline" onclick={onRetry}>Retry {label.toLowerCase()}</Button>
	</Alert.Root>
{/snippet}

{#snippet unavailable(message: string)}
	{#if quietOnError}
		<span class="text-muted-foreground">Unavailable</span>
	{:else}
		{@render failed(message)}
	{/if}
{/snippet}

{#await region}
	<div role="status" aria-label={`Loading ${label.toLowerCase()}`}>{@render skeleton()}</div>
{:then loaded}
	{#if loaded.status === 'ok'}
		{@render children(loaded.data)}
	{:else}
		{@render unavailable(loaded.message)}
	{/if}
{:catch}
	{@render unavailable(`${label} could not be loaded.`)}
{/await}
