<script lang="ts">
	import type { ReadinessItemStatus } from '$lib/domain/readinessItem';
	import * as AppDialog from '$lib/components/ui/app-dialog/index.js';
	import { cn } from '$lib/utils.js';
	import { readinessItemStatusVisuals } from './readiness-item-table.svelte';

	let {
		eyebrow,
		title,
		status,
		standing
	}: {
		eyebrow: string;
		title: string;
		status?: ReadinessItemStatus;
		standing?: string;
	} = $props();

	const dot: Record<ReadinessItemStatus, string> = {
		expired: 'bg-destructive',
		missing: 'bg-destructive',
		expiring: 'bg-warning',
		current: 'bg-success'
	};
</script>

<AppDialog.Header>
	<p class="eyebrow">
		{eyebrow}
	</p>
	<AppDialog.Title>{title}</AppDialog.Title>
	{#if status && standing}
		<AppDialog.Description>
			<span class="flex items-center gap-2">
				<span class={cn('size-2 shrink-0 rounded-full', dot[status])} aria-hidden="true"></span>
				<span class={cn('font-medium', readinessItemStatusVisuals[status].text)}>{standing}</span>
			</span>
		</AppDialog.Description>
	{/if}
</AppDialog.Header>
