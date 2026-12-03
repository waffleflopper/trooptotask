<script lang="ts" generics="W extends { hydration: LaneHydration }">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import type { DurableFeatureLane } from '$lib/access/memberAccessShape';
	import type { LaneHydration, LaneWorkspace } from '$lib/utils/laneWorkspace.svelte';
	import WorkspaceAccessRestricted from './WorkspaceAccessRestricted.svelte';
	import WorkspaceLoadError from './WorkspaceLoadError.svelte';

	let {
		workspace,
		subject,
		restrictedLane,
		skeleton,
		children
	}: {
		workspace: LaneWorkspace<W>;
		subject: string;
		restrictedLane?: DurableFeatureLane;
		skeleton?: Snippet;
		children: Snippet;
	} = $props();

	const current = $derived(workspace.state);
</script>

{#if current.status === 'failed' || (current.status === 'restricted' && !restrictedLane)}
	<WorkspaceLoadError {subject} />
{:else if current.status === 'restricted' && restrictedLane}
	<WorkspaceAccessRestricted lane={restrictedLane} level="view" />
{:else if current.status === 'pending' && skeleton && !page.data.ownsWorkspaceLoading}
	{@render skeleton()}
{:else}
	{#if current.status === 'ready' && current.refresh === 'failed'}
		<WorkspaceLoadError {subject} stale />
	{/if}
	{@render children()}
{/if}
