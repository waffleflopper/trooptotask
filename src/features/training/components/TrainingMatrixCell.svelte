<script lang="ts" module>
	import type { TrainingStatus } from '../contracts';

	export const trainingMatrixCellClasses: Record<TrainingStatus, string> = {
		current: 'text-foreground',
		'warning-yellow': 'text-warning-foreground ring-2 ring-warning ring-inset font-bold',
		'warning-orange': 'bg-warning/25 text-warning-foreground ring-2 ring-warning ring-inset font-bold',
		expired: 'bg-destructive text-destructive-foreground font-bold uppercase',
		'not-completed': 'text-danger-foreground ring-2 ring-destructive ring-inset font-bold uppercase',
		'not-required': 'text-muted-foreground/60',
		exempt: 'text-muted-foreground uppercase'
	};

	const colorAllClasses: Partial<Record<TrainingStatus, string>> = {
		current: 'bg-success-muted text-success-foreground',
		exempt: 'bg-info-muted text-info-foreground uppercase'
	};

	export function trainingMatrixCellClass(status: TrainingStatus, colorAll: boolean): string {
		return (colorAll && colorAllClasses[status]) || trainingMatrixCellClasses[status];
	}
</script>

<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn, type WithElementRef } from '$lib/utils.js';

	let {
		status,
		label,
		srLabel,
		colorAll = false,
		class: className,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLSpanElement>> & {
		status: TrainingStatus;
		label: string;
		srLabel?: string;
		colorAll?: boolean;
	} = $props();
</script>

<span
	data-slot="training-matrix-cell"
	data-status={status}
	class={cn(
		'm-0.75 inline-flex flex-1 items-center justify-center overflow-hidden px-1 text-center font-mono text-xs tracking-wider max-sm:m-0.5 max-sm:px-0 max-sm:leading-3.5 max-sm:tracking-normal',
		trainingMatrixCellClass(status, colorAll),
		className
	)}
	{...restProps}
>
	<span class="truncate max-sm:whitespace-normal" aria-hidden={srLabel ? 'true' : undefined}>{label}</span>
	{#if srLabel}
		<span class="sr-only">{srLabel}</span>
	{/if}
</span>
