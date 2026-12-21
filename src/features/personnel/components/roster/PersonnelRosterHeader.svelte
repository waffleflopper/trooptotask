<script lang="ts">
	import * as PageShell from '$lib/components/patterns/page-shell';
	import type { Snippet } from 'svelte';
	import XIcon from '@lucide/svelte/icons/x';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Toggle } from '$lib/components/ui/toggle';
	import { sameRosterFilter } from '../../rosterFilter';
	import type { RosterFilter, RosterStatusType, StatusCount, SummaryState } from '../../rosterSignals';

	interface Props {
		unitName: string;
		scopeLabel?: string | null;
		activeCount: number;
		summary: SummaryState;
		canViewAvailability: boolean;
		filter: RosterFilter | null;
		statusTypes: readonly RosterStatusType[];
		onToggleFilter: (filter: RosterFilter) => void;
	}

	let {
		unitName,
		scopeLabel = null,
		activeCount,
		summary,
		canViewAvailability,
		filter,
		statusTypes,
		onToggleFilter
	}: Props = $props();

	const presence = $derived(
		summary.kind === 'ready' && summary.value.presence.kind === 'known' ? summary.value.presence.value : null
	);
	const statusEntries = $derived.by<StatusCount[]>(() => {
		const counted = presence?.byStatus ?? [];
		if (filter?.kind !== 'status') return counted;
		const { statusTypeId } = filter;
		if (counted.some(({ type }) => type.id === statusTypeId)) return counted;
		const type = statusTypes.find((candidate) => candidate.id === statusTypeId);
		return type ? [...counted, { type, count: 0 }] : counted;
	});
	const showStrip = $derived(canViewAvailability && (summary.kind === 'pending' || presence !== null));
</script>

{#snippet count()}
	<span class="font-heading text-3xl font-semibold text-muted-foreground tabular-nums">{activeCount}</span>
{/snippet}

{#snippet entry(target: RosterFilter, count: number, label: string, dot: Snippet)}
	{@const active = sameRosterFilter(filter, target)}
	<li>
		<Toggle
			variant="pill"
			size="chip"
			disabled={count === 0 && !active}
			bind:pressed={() => active, () => onToggleFilter(target)}
		>
			{@render dot()}
			<span class="font-semibold tabular-nums">{count}</span>
			<span class={active ? 'text-background/75' : 'text-muted-foreground'}>{label}</span>
			{#if active}
				<XIcon class="size-2.75" aria-hidden="true" />
			{/if}
		</Toggle>
	</li>
{/snippet}

{#snippet presentDot()}
	<span class="size-2 shrink-0 rounded-full bg-success" aria-hidden="true"></span>
{/snippet}

{#snippet strip()}
	<ul class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm short-touch:hidden" aria-label="Today's headcount">
		{#if presence}
			{@render entry({ kind: 'present' }, presence.present, 'present', presentDot)}
			{#each statusEntries as { type, count } (type.id)}
				{#snippet statusDot()}
					<span class="size-2 shrink-0 rounded-full bg-(--dot-color)" style:--dot-color={type.color} aria-hidden="true"
					></span>
				{/snippet}
				{@render entry({ kind: 'status', statusTypeId: type.id }, count, type.name, statusDot)}
			{/each}
		{:else}
			{#each [0, 1, 2] as placeholder (placeholder)}
				<li class="flex h-7.5 items-center gap-1.5 px-3" aria-hidden="true">
					<Skeleton class="size-2" />
					<Skeleton class="h-3.5 w-16" />
				</li>
			{/each}
		{/if}
	</ul>
{/snippet}

<!-- A phone on its side drops the block and keeps what a screen reader announces. The strip goes: its counts are in the Show menu. -->
<PageShell.Header
	class="short-touch:sr-only"
	eyebrow="{unitName} · {scopeLabel ?? 'Active roster'}"
	title="Personnel"
	variant="display"
	meta={count}
	aside={showStrip ? strip : undefined}
/>
