<script lang="ts" module>
	import type { ProjectionCardChoice, ProjectionTarget } from '$features/calendar/projection/projectionCards';

	export interface EventsLaneSegment {
		readonly title: string;
		readonly href: string;
		readonly target: ProjectionTarget;
		readonly label: string;
		readonly cancelled: boolean;
		readonly host: string | null;
		readonly taskings: number;
		readonly row: number;
		readonly continuesBefore: boolean;
		readonly continuesAfter: boolean;
		readonly days: number;
		readonly room: number;
		readonly self: ProjectionCardChoice;
		readonly others: readonly ProjectionCardChoice[];
	}
</script>

<script lang="ts">
	import ProjectionMarker from './ProjectionMarker.svelte';

	let { value }: { value: EventsLaneSegment } = $props();

	const focus = 'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
	const everyone = $derived([value.self, ...value.others]);
	const hosted = $derived(value.host === null);
	const label = $derived(
		value.taskings > 0 ? `${value.label}, ${value.taskings} Tasking${value.taskings === 1 ? '' : 's'}` : value.label
	);
	const titleWidth = $derived(
		hosted ? undefined : `calc(${((value.days + value.room) / value.days) * 100}% - 0.25rem)`
	);
</script>

<div
	class={[
		'absolute inset-x-px flex h-4.25 min-w-0 items-center gap-px font-body text-xs leading-3.5',
		value.row === 0 ? 'top-1.25' : 'top-[calc(50%+2px)]'
	]}
>
	<ProjectionMarker
		target={value.target}
		href={value.href}
		{label}
		title={label}
		class={[
			'relative flex h-full min-w-0 flex-1 items-center gap-1.5 px-1.5 no-underline',
			hosted
				? 'overflow-hidden bg-primary text-primary-foreground'
				: 'border border-dashed border-muted-foreground/60 text-muted-foreground',
			!value.continuesBefore && 'rounded-l-md',
			!value.continuesAfter && 'rounded-r-md',
			value.continuesBefore && 'border-l-0',
			value.continuesAfter && 'border-r-0',
			focus
		].join(' ')}
	>
		<span
			aria-hidden="true"
			class={[
				'block max-w-(--title-width) overflow-hidden text-ellipsis whitespace-nowrap',
				hosted ? 'min-w-0 font-semibold' : 'shrink-0 font-normal',
				value.cancelled && 'line-through opacity-70'
			]}
			style:--title-width={titleWidth}>{value.title}{value.host === null ? '' : ` · ${value.host}`}</span
		>
		{#if hosted && value.taskings > 0}
			<span aria-hidden="true" class="shrink-0 font-mono text-xs leading-3 text-primary-foreground/70"
				>{value.taskings}</span
			>
		{/if}
	</ProjectionMarker>
	{#if value.others.length > 0}
		<ProjectionMarker
			label={`${value.others.length} more Events: ${value.others.map((item) => item.title).join(', ')}`}
			heading={`${everyone.length} Events`}
			choices={everyone}
			class="flex h-full shrink-0 items-center rounded-md border border-dashed border-muted-foreground/60 bg-card px-1 font-mono text-xs leading-none font-semibold text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
		>
			+{value.others.length}
		</ProjectionMarker>
	{/if}
</div>
