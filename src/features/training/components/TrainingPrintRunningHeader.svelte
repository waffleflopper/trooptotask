<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		organizationName: string;
		context: string;
		colspan: number;
		children?: Snippet;
	}

	let { organizationName, context, colspan, children }: Props = $props();
</script>

<tr>
	<td {colspan} class="p-0 pb-2">
		<div class="flex items-baseline gap-6 border-b border-foreground pb-1.5">
			<div class="flex max-w-[65%] shrink-0 flex-wrap items-baseline gap-x-3 gap-y-1">
				<span class="font-heading text-sm leading-4.5 font-bold wrap-anywhere"
					>{organizationName}</span
				>
				{#if children}
					{@render children()}
				{:else}
					<span class="eyebrow"
						>Training readiness brief</span
					>
				{/if}
			</div>
			<p
				class="min-w-0 flex-1 text-right eyebrow"
			>
				{context}
			</p>
		</div>
	</td>
</tr>
