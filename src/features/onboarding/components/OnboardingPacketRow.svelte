<script lang="ts">
	import { clockLabel, type DetailLine, type PacketStatus, type PacketSummary } from '../onboardingStatus';
	import { Button } from '$lib/components/ui/button';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	interface Props {
		summary: PacketSummary;
		name: string;
		meta: string;
		selected: boolean;
		onSelect: () => void;
	}

	let { summary, name, meta, selected, onSelect }: Props = $props();

	const STATUS_LABELS: Record<PacketStatus, string> = {
		stalled: 'Stalled',
		ready: 'Ready',
		on_track: 'On track',
		new: 'New'
	};

	function detailText(detail: DetailLine): string {
		switch (detail.kind) {
			case 'stage':
				return `${detail.stage} · ${detail.days === 1 ? '1 day' : `${detail.days} days`}`;
			case 'training':
				return 'Waiting on training record';
			case 'started_today':
				return 'Started today';
			case 'more_open':
				return `+ ${detail.count} more open`;
			case 'all_done':
				return 'Close out to finish';
			case 'none':
				return '';
		}
	}

	const STATUS_STRIPE = {
		stalled: 'border-l-warning',
		ready: 'border-l-success',
		on_track: 'border-l-border',
		new: 'border-l-border'
	} as const;

	const detail = $derived(detailText(summary.detail));
	const detailStalled = $derived(summary.detail.kind === 'stage' && summary.detail.stalled);
</script>

<Button
	variant="ghost"
	size="none"
	aria-current={selected ? 'true' : undefined}
	data-onboarding-id={summary.packet.id}
	onclick={onSelect}
	class="h-auto w-full justify-start text-left whitespace-normal"
>
	<span
		class={[
			'flex w-full items-center gap-3 rounded-lg border-l-4 px-3 py-3 font-normal',
			STATUS_STRIPE[summary.status],
			selected && 'bg-muted'
		]}
	>
		<span
			class={[
				'w-16 shrink-0 text-sm font-medium',
				summary.status === 'stalled' && 'text-warning-foreground',
				summary.status === 'ready' && 'text-success-foreground',
				(summary.status === 'on_track' || summary.status === 'new') && 'text-muted-foreground'
			]}
		>
			{STATUS_LABELS[summary.status]}
		</span>
		<span class="grid min-w-0 flex-1 gap-2 md:grid-cols-2 md:gap-4">
			<span class="grid min-w-0 gap-0.5">
				<span class="truncate font-semibold">{name}</span>
				<span class="truncate text-xs text-muted-foreground">{meta}</span>
			</span>
			<span class="grid min-w-0 gap-0.5">
				<span class="truncate">{summary.focus?.stepName ?? 'All steps done'}</span>
				{#if detail}
					<span
						class={['truncate font-mono text-xs', detailStalled ? 'text-warning-foreground' : 'text-muted-foreground']}
					>
						{detail}
					</span>
				{/if}
			</span>
		</span>
		<span class="grid shrink-0 justify-items-end gap-1 sm:flex sm:items-center sm:gap-3">
			<span class="order-2 grid w-full gap-1.5 sm:order-1 sm:w-24 sm:shrink-0">
				<span class="text-right font-mono text-xs">{summary.done} of {summary.total}</span>
				<span aria-hidden="true" class="h-1 overflow-hidden rounded-full bg-muted">
					<span
						class={['block h-full w-(--bar-width)', summary.status === 'ready' ? 'bg-success' : 'bg-foreground']}
						style:--bar-width={`${summary.total ? (100 * summary.done) / summary.total : 0}%`}
					></span>
				</span>
			</span>
			<span class="order-1 min-w-14 text-right font-mono text-xs whitespace-nowrap sm:order-2">
				{clockLabel(summary.clock)}
			</span>
		</span>
		<ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
	</span>
</Button>
