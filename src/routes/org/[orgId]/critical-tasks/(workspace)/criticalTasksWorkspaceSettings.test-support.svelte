<script lang="ts">
	import { getCriticalTasksWorkspace } from '$features/critical-tasks';

	const workspace = getCriticalTasksWorkspace();
</script>

<pre data-testid="workspace-settings">{JSON.stringify(workspace.value?.data.settings ?? null)}</pre>
