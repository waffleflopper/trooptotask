<script lang="ts">
	interface Props {
		code: string;
		color: string;
		size?: 'marker' | 'row';
		label?: string;
		onclick?: () => void;
	}

	let { code, color, size = 'marker', label, onclick }: Props = $props();

	const chip = $derived([
		'overflow-hidden rounded-sm border border-(color:--chip-color) bg-card font-mono font-extrabold text-ellipsis whitespace-nowrap text-foreground uppercase',
		size === 'marker'
			? 'max-w-full px-0.75 text-xs leading-tight'
			: 'flex h-5 min-w-8 shrink-0 items-center justify-center px-1 text-xs'
	]);
</script>

{#if onclick}
	<button
		type="button"
		class={[
			chip,
			'pointer-events-auto cursor-pointer hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
		]}
		style:--chip-color={color}
		aria-label={label}
		title={label}
		{onclick}>{code}</button
	>
{:else}
	<span class={chip} style:--chip-color={color} title={label || undefined} aria-hidden="true">{code}</span>
{/if}
