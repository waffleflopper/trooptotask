<script lang="ts" generics="Props extends object">
	import { untrack, type Component } from 'svelte';
	import { createCapabilityMap } from '$lib/access/memberAccessShape';
	import { setCalendarRangeCoordinator } from '../calendarWorkspaceLane';
	import { CalendarRangeCoordinator, type CalendarRangeOptions } from '../contexts/CalendarRangeCoordinator.svelte';

	type Range = { rangeStart: string; rangeEnd: string };

	let {
		component: Child,
		props,
		orgId = 'org-1',
		carried,
		loadRange
	}: {
		component: Component<Props>;
		props: Props;
		orgId?: string;
		carried: (Range & { availabilityRange: Range }) | 'pending';
		loadRange?: CalendarRangeOptions['loadRange'];
	} = $props();

	setCalendarRangeCoordinator(
		new CalendarRangeCoordinator({
			workspace: {
				get state(): CalendarRangeOptions['workspace']['state'] {
					return carried === 'pending'
						? { status: 'pending' }
						: { status: 'ready', value: { data: carried }, refresh: 'idle' };
				}
			},
			shell: () => ({ org: { id: orgId }, member: { capabilityMap: createCapabilityMap('view') } }),
			loadRange: untrack(() => loadRange)
		})
	);
</script>

<Child {...props} />
