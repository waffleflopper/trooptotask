<script lang="ts">
	import { getAccountPreferencesContext } from '$features/identity';
	import { CalendarPageContext, calendarViewCoverage, calendarStore, type CalendarPageData } from '$features/calendar';
	import { getCalendarRangeCoordinator, getCalendarWorkspace } from '$features/calendar/calendarWorkspaceLane';
	import CalendarPageView from '$features/calendar/components/CalendarPageView.svelte';
	import { getAppShellContext } from '$features/app-shell';
	import { untrack } from 'svelte';
	import WorkspaceLoadError from '../WorkspaceLoadError.svelte';

	let { data } = $props();

	const org = getAppShellContext();
	const preferences = getAccountPreferencesContext();
	const range = getCalendarRangeCoordinator();
	const shell = $derived(data.shell.kind === 'ready' ? data.shell : null);
	const workspace = getCalendarWorkspace();
	const calendarBootstrap = $derived(workspace.value ?? null);

	const pageData = $derived.by(
		(): CalendarPageData => ({
			orgId: data.shell.org.id,
			orgName: data.shell.org.name,
			userId: shell?.user.id ?? null,
			calendar: calendarBootstrap ? { data: calendarBootstrap.data } : undefined,
			holds: (coverage) => range.holds(coverage),
			reread: (coverage) => range.reread(coverage),
			activeOnboardingPersonnelIds: calendarBootstrap?.data.activeOnboardingPersonnelIds,
			disabledFeatures: shell?.org.disabledFeatures
		})
	);
	const viewData = $derived.by(() => ({
		orgId: pageData.orgId,
		orgUrlSegment: data.shell.org.urlSegment,
		orgName: pageData.orgName ?? 'Troop to Task'
	}));
	const ctx = new CalendarPageContext(
		() => pageData,
		org,
		(patch) => preferences.patch({ calendar: patch })
	);
	ctx.syncUserPreferences(untrack(() => preferences.value.calendar));
	// Events load with the visible range, sharing its read, but only behind the Events & Taskings switch.
	const viewCoverage = $derived.by(() => {
		const base = calendarViewCoverage(calendarStore.focusDay, ctx.viewMode);
		return ctx.showEvents ? { ...base, events: base.assignments } : base;
	});
	const view = range.need(() => viewCoverage);
	let activeAccessKey: string | null = null;

	$effect(() => {
		const nextAccessKey = JSON.stringify([
			data.shell.org.id,
			shell?.user.id,
			org.role,
			org.capabilityMap.calendar,
			org.scopeSet
		]);
		if (activeAccessKey !== null && activeAccessKey !== nextAccessKey) {
			untrack(() => {
				ctx.closePopover();
				ctx.closeEditor();
				ctx.closeAssignmentModal();
			});
		}
		activeAccessKey = nextAccessKey;
	});

	$effect(() => {
		const calendarPreferences = preferences.value.calendar;
		untrack(() => ctx.syncUserPreferences(calendarPreferences));
	});
</script>

{#if view.heldRereadFailed}
	<WorkspaceLoadError subject="Calendar" stale />
{/if}
<CalendarPageView
	{ctx}
	data={viewData}
	rangeStatus={view.matrixStatus}
	onRetryRange={() => view.retry()}
	projection={range.projection}
	projectionStatus={view.eventsStatus}
	onRetryProjection={() => view.retry()}
	taskingFacts={range.taskingFacts}
	onTaskingsChanged={() =>
		range.reread({ events: calendarViewCoverage(calendarStore.focusDay, ctx.viewMode).assignments })}
/>
