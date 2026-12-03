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
		/** The days the Calendar Lane workspace carries; without them it is still loading. */
		carried?: Range & { availabilityRange: Range };
		loadRange?: CalendarRangeOptions['loadRange'];
	} = $props();

	// Renders `component` under a Calendar layout whose workspace carries `carried` for a Calendar viewer of `orgId`.
	setCalendarRangeCoordinator(
		new CalendarRangeCoordinator({
			workspace: {
				get state(): CalendarRangeOptions['workspace']['state'] {
					return carried ? { status: 'ready', value: { data: carried }, refresh: 'idle' } : { status: 'pending' };
				}
			},
			shell: () => ({ org: { id: orgId }, member: { capabilityMap: createCapabilityMap('view') } }),
			loadRange: untrack(() => loadRange)
		})
	);
</script>

<Child {...props} />
