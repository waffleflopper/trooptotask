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
		access,
		skeleton,
		children
	}: {
		workspace: LaneWorkspace<W>;
		subject: string;
		/** The lane whose view access a denial names. */
		access?: DurableFeatureLane;
		/** Shown while the workspace loads. Without it the pages draw their own loading state. */
		skeleton?: Snippet;
		children: Snippet;
	} = $props();

	const current = $derived(workspace.state);
</script>

{#if current.status === 'failed' || (current.status === 'restricted' && !access)}
	<WorkspaceLoadError {subject} />
{:else if current.status === 'restricted' && access}
	<WorkspaceAccessRestricted lane={access} level="view" />
{:else if current.status === 'pending' && skeleton && !page.data.ownsWorkspaceLoading}
	{@render skeleton()}
{:else}
	{#if current.status === 'ready' && current.refresh === 'failed'}
		<WorkspaceLoadError {subject} stale />
	{/if}
	{@render children()}
{/if}
