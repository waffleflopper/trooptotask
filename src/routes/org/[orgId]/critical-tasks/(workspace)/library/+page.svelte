<script lang="ts">
	import { getAppShellContext } from '$features/app-shell';
	const org = getAppShellContext();
	import IctTaskLibraryPage from '$features/critical-tasks/components/IctTaskLibraryPage.svelte';
	import { getCriticalTasksWorkspace } from '$features/critical-tasks';
	const workspace = getCriticalTasksWorkspace();

	let { data } = $props();
</script>

<IctTaskLibraryPage
	{org}
	data={{ ...data, orgId: data.shell.org.id }}
	settings={workspace.value?.data.settings}
	importHref={`/org/${org.orgUrlSegment}/critical-tasks/library/import`}
/>
