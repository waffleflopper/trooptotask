<script lang="ts">
	import { onDestroy } from 'svelte';
	import { groupsStore, lastFirstSplitter, rosterPersonReference, rosterStore } from '$features/personnel';
	import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
	import { ImportFlow } from '$lib/components/patterns/import-flow';
	import { getCalendarRangeCoordinator, getCalendarWorkspace } from '../calendarWorkspaceLane';
	import { NEW_STATUS_TYPE_COLORS, type CalendarDateRange, type CalendarOperationsPageAccess } from '../contracts';
	import { createStatusImportLane, type StatusImportColumns } from '../import/statusImportLane';
	import { availabilityStore } from '../stores/availability.svelte';
	import { statusTypesStore } from '../stores/statusTypes.svelte';

	let { org, orgId, orgName }: { org: CalendarOperationsPageAccess; orgId: string; orgName: string } = $props();

	const workspace = getCalendarWorkspace();
	const range = getCalendarRangeCoordinator();

	const loaded: CalendarDateRange[] = [];
	let mounted = true;
	onDestroy(() => {
		mounted = false;
	});

	const canConfigureStatusTypes = $derived(
		org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.calendar.configureStatusTypes).allowed
	);

	const lane = $derived(
		workspace.state.status === 'ready'
			? createStatusImportLane({
					orgId,
					orgUrlSegment: org.orgUrlSegment,
					person: rosterPersonReference<StatusImportColumns>(
						rosterStore.readModel({ fallbackGroupName: orgName }).scoped(org.scopeSet, { status: 'active' })
							.flatPersonnel,
						[],
						groupsStore.orgId === orgId ? groupsStore.items : []
					),
					nameSplitter: lastFirstSplitter<StatusImportColumns>(),
					statusTypes: statusTypesStore.items,
					entries: availabilityStore.items,
					loaded,
					createStatusType: canConfigureStatusTypes
						? (name) => statusTypesStore.add({ name, ...NEW_STATUS_TYPE_COLORS, shortLabel: null, rosterEffect: 'A' })
						: undefined,
					reread: (coverage) => range.reread(coverage),
					isMounted: () => mounted
				})
			: null
	);
</script>

<ImportFlow {lane} title="Import statuses" eyebrow="Calendar · Import" />
