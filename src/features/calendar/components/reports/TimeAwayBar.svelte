<script lang="ts">
	import type { StatusType } from '$features/calendar/contracts';

	interface Props {
		segments: { statusTypeId: string; value: number }[];
		max: number;
		statusTypes: readonly StatusType[];
		label: string;
		marker?: number | null;
		class?: string;
	}

	let { segments, max, statusTypes, label, marker = null, class: className = 'h-3' }: Props = $props();

	const colorOf = (id: string) => statusTypes.find((status) => status.id === id)?.color ?? 'var(--muted-foreground)';
	const percentOf = (value: number) => `${max > 0 ? (value / max) * 100 : 0}%`;
</script>

<div class="relative bg-foreground/10 {className}" role="img" aria-label={label}>
	<div class="flex h-full overflow-hidden">
		{#each segments as segment (segment.statusTypeId)}
			<span
				class="h-full w-(--segment-width) shrink-0 bg-(--segment-color)"
				style:--segment-width={percentOf(segment.value)}
				style:--segment-color={colorOf(segment.statusTypeId)}
			></span>
		{/each}
	</div>
	{#if marker !== null}
		<span
			class="pointer-events-none absolute -top-1 -bottom-1 left-(--marker-left) border-l border-dashed border-foreground"
			style:--marker-left={percentOf(marker)}
			aria-hidden="true"
		></span>
	{/if}
</div>
