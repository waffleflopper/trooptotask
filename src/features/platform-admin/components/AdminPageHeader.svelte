<script lang="ts">
	import type { Snippet } from 'svelte';
	import * as PageShell from '$lib/components/patterns/page-shell';

	interface Props {
		eyebrow: string;
		title: string | Snippet;
		description?: string | Snippet;
		aside?: Snippet;
		commands?: Snippet;
	}

	let { eyebrow, title, description, aside, commands }: Props = $props();
</script>

{#snippet sentence()}
	<div class="min-h-6 text-base leading-6 text-foreground max-sm:hidden">
		{#if typeof description === 'string'}{description}{:else}{@render description?.()}{/if}
	</div>
{/snippet}

<div class="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
	<PageShell.Header
		{eyebrow}
		{title}
		variant="display"
		subtitle={description ? sentence : undefined}
		class="min-w-0 flex-1 basis-[34rem]"
	/>
	{#if aside}
		<div class="max-sm:hidden">{@render aside()}</div>
	{/if}
	{#if commands}
		<div class="min-w-0 max-sm:w-full">{@render commands()}</div>
	{/if}
</div>
