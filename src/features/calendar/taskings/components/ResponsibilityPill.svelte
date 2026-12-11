<script lang="ts">
	import type { SummaryResponsibility } from '../eventWorkModel';
	import type { GroupLabels, TaskingResponsibility } from '../taskingModel';

	interface Props {
		responsibility: TaskingResponsibility | SummaryResponsibility;
		groups?: GroupLabels;
		size?: 'default' | 'sm';
	}

	let { responsibility, groups = {}, size = 'default' }: Props = $props();

	const organization = $derived(responsibility.kind === 'organization');
	const label = $derived(
		responsibility.kind === 'organization'
			? 'Unit'
			: 'name' in responsibility
				? responsibility.name
				: (groups[responsibility.groupId] ?? 'Another group')
	);
</script>

<span
	class={[
		'inline-flex max-w-full shrink-0 items-center rounded-full border eyebrow font-semibold',
		size === 'sm' ? 'h-4.5 px-1.75' : 'h-5.5 px-2.25',
		organization ? 'border-foreground text-foreground' : 'border-border bg-muted text-foreground'
	]}
>
	<span class="truncate">{label}</span>
</span>
