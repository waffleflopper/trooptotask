<script lang="ts">
	import type { Snippet } from 'svelte';
	import * as Collapsible from '$lib/components/ui/collapsible/index.js';
	import { cn } from '$lib/utils.js';

	interface Props {
		class?: string;
		title: string;
		description?: string;
		open?: boolean;
		children?: Snippet;
	}

	let { class: className, title, description, open = false, children }: Props = $props();
</script>

<div
	data-slot="type-management-workspace-disclosure"
	class={cn('rounded-md border border-border bg-muted/20 p-3', className)}
>
	<Collapsible.Root {open}>
		<Collapsible.Trigger
			data-slot="type-management-workspace-disclosure-summary"
			class="group flex w-full cursor-pointer items-start justify-between text-left"
		>
			<span class="grid gap-1">
				<span class="eyebrow font-semibold">{title}</span>
				{#if description}
					<span class="text-sm text-muted-foreground">{description}</span>
				{/if}
			</span>
			<span class="ml-3 text-sm text-muted-foreground group-data-[state=open]:hidden">Show</span>
			<span class="ml-3 hidden text-sm text-muted-foreground group-data-[state=open]:inline">Hide</span>
		</Collapsible.Trigger>
		<Collapsible.Content data-slot="type-management-workspace-disclosure-content" class="mt-4">
			<div class="grid gap-3">{@render children?.()}</div>
		</Collapsible.Content>
	</Collapsible.Root>
</div>
