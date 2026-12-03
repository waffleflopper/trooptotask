<script lang="ts">
	import { page } from '$app/state';
	import { calendarWorkspaceLane, setCalendarWorkspace } from '$features/calendar/calendarWorkspaceLane';
	import { CalendarWorkspaceSkeleton, type CalendarWorkspaceResult } from '$features/calendar';
	import { LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import LaneWorkspaceRegion from '../LaneWorkspaceRegion.svelte';

	let { children, data } = $props();
	const workspace = new LaneWorkspace<CalendarWorkspaceResult>({
		source: () => data.calendar?.data,
		shell: () => data.shell,
		lane: calendarWorkspaceLane
	});
	setCalendarWorkspace(workspace);
</script>

<LaneWorkspaceRegion {workspace} subject="Calendar" restrictedLane="calendar">
	{#snippet skeleton()}
		<CalendarWorkspaceSkeleton shape={page.route?.id === '/org/[orgId]/calendar' ? 'grid' : 'page'} />
	{/snippet}
	{@render children()}
</LaneWorkspaceRegion>
