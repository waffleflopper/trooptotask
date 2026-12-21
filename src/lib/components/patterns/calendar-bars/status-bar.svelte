<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { BarLabel, BarStatus } from './bar-layout';
	import { cn } from '$lib/utils';

	interface Props extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
		status: Pick<BarStatus, 'color' | 'textColor'>;
		label: BarLabel;
		size?: 'regular' | 'lane' | 'compact';
		continuesBefore?: boolean;
		continuesAfter?: boolean;
		/** On a phone, shown in place of the label and kept in view beside the name column while the bar slides. */
		phoneCode?: string;
	}

	let {
		status,
		label,
		size = 'regular',
		continuesBefore = false,
		continuesAfter = false,
		phoneCode,
		class: className,
		...rest
	}: Props = $props();

	const text = $derived.by(() => {
		switch (label.kind) {
			case 'none':
				return '';
			case 'name-note':
				return label.name;
			case 'with-length':
				return `${label.text} · ${label.days}D`;
			default:
				return label.text;
		}
	});
</script>

<span
	data-slot="status-bar"
	class={cn(
		'flex h-7 min-w-0 items-center gap-1.5 overflow-clip rounded-md bg-(--status-bg) px-1.75 whitespace-nowrap text-(--status-fg)',
		size !== 'regular' && 'gap-1 rounded-md px-1.25',
		phoneCode && 'max-md:px-1 short-touch:px-0.5',
		continuesBefore && 'rounded-l-none',
		continuesAfter && 'rounded-r-none',
		className
	)}
	style:--status-bg={status.color}
	style:--status-fg={status.textColor}
	{...rest}
>
	{#if continuesBefore}<ChevronLeft class="-mx-1 size-3 shrink-0" aria-hidden="true" />{/if}
	{#if text}
		<span
			class={[
				'min-w-0 truncate font-mono font-semibold tracking-wider uppercase',
				phoneCode && 'max-md:sticky max-md:left-(--bar-label-left) max-md:tracking-normal',
				size === 'regular' && 'text-xs leading-3',
				size === 'lane' && 'text-xs leading-none',
				size === 'compact' && 'text-xs leading-2.5'
			]}
		>
			{#if phoneCode}<span class="md:hidden">{phoneCode}</span><span class="max-md:hidden">{text}</span
				>{:else}{text}{/if}
		</span>
	{/if}
	{#if label.kind === 'name-note'}
		<span
			class={[
				'min-w-0 truncate font-body opacity-92',
				phoneCode && 'max-md:hidden',
				size === 'regular' ? 'text-xs leading-3' : 'text-xs leading-none'
			]}>{label.note}</span
		>
	{/if}
	{#if continuesAfter}<ChevronRight class="-mx-1 ml-auto size-3 shrink-0" aria-hidden="true" />{/if}
</span>
