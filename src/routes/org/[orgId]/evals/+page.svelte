<script lang="ts">
	import {
		getRatingSchemeWorkspace,
		RatingSchemePageContext,
		RatingSchemePageView,
		loadRatingSchemeModals
	} from '$features/rating-scheme';
	import type { RatingSchemePageData } from '$features/rating-scheme';
	import { submitDeletionRequest } from '$features/deletion-requests';
	import { ModalRegistry } from '$lib/web/modalRegistry.svelte';
	import { getAppShellContext } from '$features/app-shell';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import type { RatingSchemeWorkspaceResult } from '$features/rating-scheme/contracts';
	import WorkspaceLoadError from '../WorkspaceLoadError.svelte';

	let { data } = $props();

	const org = getAppShellContext();
	const modals = new ModalRegistry();

	function createPageData(workspace: RatingSchemeWorkspaceResult): RatingSchemePageData {
		return {
			orgId: data.shell.org.id,
			orgName: data.shell.org.name,
			ratingSchemeEntries: workspace.data.ratingSchemeEntries,
			personnelLookup: workspace.data.personnelLookup
		};
	}

	function createContext(workspace: RatingSchemeWorkspaceResult): RatingSchemePageContext {
		return new RatingSchemePageContext(createPageData(workspace), modals, org);
	}

	const workspace = getRatingSchemeWorkspace();
</script>

<svelte:head>
	<title>Evaluations - Troop to Task</title>
</svelte:head>

{#if workspace.state.status === 'pending'}
	<section
		class="flex flex-col gap-4 px-6 pt-4 pb-5 max-sm:p-3"
		aria-live="polite"
		role="status"
		aria-label="Loading evaluations"
	>
		<div class="grid gap-2">
			<Skeleton class="h-3.5 w-48" />
			<Skeleton class="h-9 w-32 sm:h-12" />
			<Skeleton class="h-4 w-full max-w-md" />
		</div>
		<Skeleton class="h-22 w-full rounded-lg sm:h-12.5" />
		<div class="grid gap-9">
			{#each [0, 1] as group (group)}
				<div class="grid gap-1">
					<div class="border-b-2 border-foreground pb-2.5">
						<Skeleton class="h-7.5 w-72" />
					</div>
					<div class="grid gap-2 py-4 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-x-6">
						<div class="grid content-start gap-1.5 lg:pt-2.5">
							<Skeleton class="h-4 w-40" />
							<Skeleton class="h-3 w-24" />
						</div>
						<Skeleton class="h-28 w-full rounded-lg" />
					</div>
				</div>
			{/each}
		</div>
	</section>
{:else if workspace.value}
	{@const ctx = createContext(workspace.value)}
	{@const personnelLookup = workspace.value.data.personnelLookup}
	<RatingSchemePageView {ctx} {personnelLookup} />
	{#await loadRatingSchemeModals() then { default: RatingSchemeModals }}
		<RatingSchemeModals
			{modals}
			{personnelLookup}
			orgId={ctx.orgId}
			onRequestDeletion={(id, description, isCurrent) =>
				submitDeletionRequest(ctx.orgId, 'rating_scheme_entry', id, description, `/org/${ctx.orgId}/evals`, isCurrent)}
		/>
	{/await}
{:else if workspace.state.status === 'absent'}
	<WorkspaceLoadError subject="Evaluations" />
{/if}
