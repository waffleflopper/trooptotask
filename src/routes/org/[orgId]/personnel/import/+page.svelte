<script lang="ts">
	import { getAppShellContext } from '$features/app-shell';
	import { createPersonnelImportLane, getPersonnelWorkspace, groupsStore, retainImportData } from '$features/personnel';
	import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
	import { ImportFlow } from '$lib/components/patterns/import-flow';
	import WorkspaceLoadError from '../../WorkspaceLoadError.svelte';

	let { data } = $props();

	const org = getAppShellContext();

	const workspace = getPersonnelWorkspace();

	const importData = retainImportData(() => ({ orgId: data.shell.org.id, streamed: data.personnelImport }));

	const lane = $derived(
		workspace.value && importData.current?.state === 'ready'
			? createPersonnelImportLane({
					orgId: org.orgId,
					orgUrlSegment: org.orgUrlSegment ?? org.orgId,
					personnel: workspace.value.data.personnel,
					dodIds: importData.current.dodIds,
					archived: importData.current.archived,
					canRestore: (groupId) =>
						org.affordanceForFeatureAction(
							POLICY_ACTION_CATALOG.personnel.restoreRecords,
							groupId ? { kind: 'group', groupId } : { kind: 'organization' }
						).allowed,
					groups: groupsStore.orgId === org.orgId ? groupsStore.items : workspace.value.data.groups,
					rankCatalog: workspace.value.data.rankCatalog,
					canManageGroups: org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.personnel.manageGroups).allowed,
					allowUnassigned: org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.personnel.importRecords, {
						kind: 'organization'
					}).allowed
				})
			: null
	);
</script>

{#key data.shell.org.id}
	{#if importData.current?.state === 'failed'}
		<WorkspaceLoadError subject="Personnel import" />
	{:else}
		{#if importData.current?.state === 'ready' && importData.current.stale}
			<WorkspaceLoadError subject="Personnel import" stale />
		{/if}
		<ImportFlow {lane} title="Import roster" eyebrow="Personnel · Import" />
	{/if}
{/key}
