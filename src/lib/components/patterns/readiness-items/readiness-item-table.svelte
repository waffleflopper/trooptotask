<script lang="ts" module>
	import type { ReadinessItemStatus } from '$lib/domain/readinessItem';

	export interface ReadinessItemRow {
		id: string;
		status: ReadinessItemStatus;
		name: string;
		detail: string;
		recordedOn: string | null;
		expiresOn: string | null;
	}

	export const readinessItemStatusVisuals: Record<ReadinessItemStatus, { label: string; rule: string; text: string }> =
		{
			expired: { label: 'Expired', rule: 'border-l-destructive', text: 'text-danger-foreground' },
			missing: { label: 'Missing', rule: 'border-l-destructive', text: 'text-danger-foreground' },
			expiring: { label: 'Expiring', rule: 'border-l-warning', text: 'text-warning-foreground' },
			current: { label: 'Current', rule: 'border-l-transparent', text: 'text-success-foreground' }
		};
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { isReadinessProblem } from '$lib/domain/readinessItem';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Table from '$lib/components/ui/table/index.js';
	import { cn } from '$lib/utils.js';
	import { formatDayMonthYear } from '$lib/utils/dates';

	let {
		eyebrow,
		note,
		action,
		itemLabel,
		recordedLabel,
		rows,
		emptyMessage,
		onOpen,
		footerEnd,
		currentPreview = 4
	}: {
		eyebrow: string;
		note: string;
		action?: Snippet;
		itemLabel: string;
		recordedLabel: string;
		rows: ReadinessItemRow[];
		emptyMessage: string;
		onOpen: (id: string) => void;
		footerEnd?: Snippet;
		currentPreview?: number;
	} = $props();

	let showAllCurrent = $state(false);

	const problems = $derived(rows.filter((row) => isReadinessProblem(row.status)));
	const current = $derived(rows.filter((row) => !isReadinessProblem(row.status)));
	const ready = $derived(rows.filter((row) => row.status === 'current' || row.status === 'expiring').length);
	const hiddenCount = $derived(showAllCurrent ? 0 : Math.max(0, current.length - currentPreview));
	const shownCurrent = $derived(showAllCurrent ? current : current.slice(0, currentPreview));
	const canToggle = $derived(current.length > currentPreview);
	const labelClass = 'eyebrow';
</script>

<section class="flex flex-col gap-3.5" aria-label={eyebrow}>
	<header class="flex items-end justify-between gap-4">
		<div class="flex flex-col gap-0.5">
			<h2 class={labelClass}>{eyebrow}</h2>
			<p class="flex flex-wrap items-baseline gap-x-2.5">
				<span class="font-heading text-3xl leading-9 font-bold text-foreground">{ready} of {rows.length} ready</span>
				<span class="text-sm text-muted-foreground">{note}</span>
			</p>
		</div>
		{@render action?.()}
	</header>

	<div class="overflow-clip rounded-md border">
		<Table.Root>
			<Table.Header>
				<Table.Row>
					<Table.Head class="w-20">Status</Table.Head>
					<Table.Head>{itemLabel}</Table.Head>
					<Table.Head class="w-31.5">{recordedLabel}</Table.Head>
					<Table.Head class="w-31.5">Expires</Table.Head>
					<Table.Head class="w-10"><span class="sr-only">Open</span></Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each problems as row (row.id)}
					{@render itemRow(row)}
				{/each}
				{#if current.length > 0}
					<Table.Row>
						<Table.Head colspan={5} scope="colgroup">
							<span class={labelClass}>Current · {current.length}</span>
							<span class="ml-2.5 text-sm text-muted-foreground">soonest expiry first</span>
						</Table.Head>
					</Table.Row>
				{/if}
				{#each shownCurrent as row (row.id)}
					{@render itemRow(row)}
				{/each}
				{#if rows.length === 0}
					<Table.Row>
						<Table.Cell colspan={5} class="whitespace-normal">
							<span class="text-muted-foreground">{emptyMessage}</span>
						</Table.Cell>
					</Table.Row>
				{/if}
			</Table.Body>
		</Table.Root>
		{#if canToggle || footerEnd}
			<div class="flex items-center justify-between gap-4 border-t py-2.5 pr-3.5 pl-4.25 text-sm">
				{#if canToggle}
					<Button
						variant="link"
						size="none"
						aria-expanded={showAllCurrent}
						onclick={() => (showAllCurrent = !showAllCurrent)}
					>
						{showAllCurrent ? 'Show fewer current' : `Show ${hiddenCount} more current`}
					</Button>
				{:else}
					<span></span>
				{/if}
				{@render footerEnd?.()}
			</div>
		{/if}
	</div>
</section>

{#snippet itemRow(row: ReadinessItemRow)}
	{@const visual = readinessItemStatusVisuals[row.status]}
	{@const problem = isReadinessProblem(row.status)}
	<Table.Row class="relative">
		<Table.Cell class="w-20">
			<span aria-hidden="true" class={cn('absolute inset-y-0 left-0 border-l-3', visual.rule)}></span>
			<span class={cn(problem ? 'font-semibold' : 'font-medium', visual.text)}>{visual.label}</span>
		</Table.Cell>
		<Table.Cell class="whitespace-normal">
			<span class={cn('block text-foreground', problem ? 'font-semibold' : 'font-medium')}>
				{row.name}
			</span>
			<span class="mt-0.5 block text-muted-foreground">{row.detail}</span>
		</Table.Cell>
		<Table.Cell>
			<span class="text-secondary-foreground">{row.recordedOn ? formatDayMonthYear(row.recordedOn) : '—'}</span>
		</Table.Cell>
		<Table.Cell>
			<span
				class={cn(
					!row.expiresOn
						? 'text-muted-foreground'
						: problem
							? cn('font-medium', visual.text)
							: 'text-secondary-foreground'
				)}
			>
				{row.expiresOn ? formatDayMonthYear(row.expiresOn) : '—'}
			</span>
		</Table.Cell>
		<Table.Cell>
			<!-- The stretched ::after makes the whole row the button. A pressed translate would make the button
			     its containing block, shrinking the target between press and release so the click is lost. -->
			<Button
				variant="ghost"
				size="icon-sm"
				class="after:absolute after:inset-0 active:not-aria-[haspopup]:translate-none"
				aria-label={`Open ${row.name}`}
				onclick={() => onOpen(row.id)}
			>
				<EllipsisIcon class="size-4" />
			</Button>
		</Table.Cell>
	</Table.Row>
{/snippet}
