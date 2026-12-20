<script lang="ts">
	import { onDestroy } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CircleDashed from '@lucide/svelte/icons/circle-dashed';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import * as Popover from '$lib/components/ui/popover';
	import { Progress } from '$lib/components/ui/progress';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import type { SetupEntryData } from './entry';
	import type { SetupModel } from './model';
	import { SETUP_STEPS } from './registry';
	import { fetchSetupProgress, postSetupPromptChoice, setupErrorMessage } from './setupClient';
	import { SETUP_GROUP_LABELS } from './setupFlow.svelte';

	interface Props {
		orgId: string;
		orgUrlSegment: string;
		entry: Promise<SetupEntryData | null>;
		/** `menu` is a row in the phone's More sheet, where progress opens inline in place of a popover. */
		placement?: 'header' | 'menu';
	}

	let { orgId, orgUrlSegment, entry, placement = 'header' }: Props = $props();

	let resolved = $state<SetupEntryData | null>(null);
	let open = $state(false);
	let progress = $state<
		{ status: 'loading' } | { status: 'ready'; model: SetupModel } | { status: 'error'; message: string }
	>({ status: 'loading' });
	let pending = $state(false);
	let error = $state<string | null>(null);
	let request = 0;
	onDestroy(() => request++);

	$effect(() => {
		const pendingEntry = entry;
		let live = true;
		pendingEntry.then(
			(data) => live && (resolved = data?.orgId === orgId ? data : null),
			() => live && (resolved = null)
		);
		return () => {
			live = false;
		};
	});

	const menuRow =
		'flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

	const resume = $derived(resolved?.entry.resume ?? null);
	const newStep = $derived(
		resume?.kind === 'newFeature' ? SETUP_STEPS.find(({ key }) => key === resume.step) : undefined
	);

	async function load() {
		const mine = ++request;
		progress = { status: 'loading' };
		error = null;
		pending = false;
		try {
			const model = await fetchSetupProgress(orgUrlSegment);
			if (mine === request) progress = { status: 'ready', model };
		} catch (cause) {
			if (mine === request) progress = { status: 'error', message: setupErrorMessage(cause) };
		}
	}

	function setOpen(next: boolean) {
		if (next === open || pending) return;
		open = next;
		if (next) void load();
		else request++;
	}

	async function neverAskAgain() {
		if (pending) return;
		const mine = request;
		pending = true;
		error = null;
		try {
			await postSetupPromptChoice(orgUrlSegment, 'setup', 'never');
		} catch (cause) {
			if (mine === request) {
				error = setupErrorMessage(cause);
				pending = false;
			}
			return;
		}
		if (mine === request) {
			pending = false;
			open = false;
			request++;
		}
		// The choice is saved even if More closed first and took this component with it.
		await invalidate('app:organization-setup');
	}
</script>

{#snippet panel()}
	<div class="grid gap-2 p-2.5">
		<p class="eyebrow">Unit setup</p>
		{#if progress.status === 'ready'}
			{@const { reviewed, total, unanswered } = progress.model}
			<p class="flex items-baseline gap-2">
				<span class="font-heading text-3xl leading-8 font-extrabold" data-setup-reviewed>{reviewed} of {total}</span>
				<span class="text-muted-foreground">reviewed</span>
			</p>
			<Progress value={reviewed} max={total} aria-label="Setup progress" />
			{#if progress.model.steps.some((step) => step.loadErrors.length)}
				<p class="text-sm leading-4.5 text-muted-foreground">
					Some of your unit’s data didn’t load, so more steps may already be done.
				</p>
			{/if}
			{#if unanswered.length}
				<ul class="grid border-t border-border pt-1.5">
					{#each unanswered as step (step.key)}
						<li class="flex h-8 items-center gap-2.5">
							<span class="size-2 shrink-0 rounded-full border-2 border-muted-foreground/50" aria-hidden="true"></span>
							<span class="min-w-0 flex-1 truncate">{step.title}</span>
							<span class="shrink-0 eyebrow">
								{SETUP_GROUP_LABELS[step.group]}
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		{:else if progress.status === 'loading'}
			<Skeleton class="h-7 w-28" />
			<Skeleton class="h-1 w-full" />
			<div class="grid gap-2 border-t border-border pt-3" aria-hidden="true">
				<Skeleton class="h-4 w-3/4" />
				<Skeleton class="h-4 w-2/3" />
				<Skeleton class="h-4 w-1/2" />
			</div>
		{:else}
			<Alert.Root variant="destructive" role="alert">
				<Alert.Description>Couldn’t load setup progress. {progress.message}</Alert.Description>
			</Alert.Root>
		{/if}
	</div>
	{#if error}
		<Alert.Root variant="destructive" role="alert">
			<Alert.Description>{error}</Alert.Description>
		</Alert.Root>
	{/if}
	<div class="flex flex-wrap items-center gap-2.5 pt-1">
		{#if progress.status === 'ready'}
			{@const next = progress.model.unanswered[0]}
			<Button
				href={`/org/${orgUrlSegment}/setup/${progress.model.firstUnansweredSlug}`}
				disabled={pending}
				onclick={() => (open = false)}
				data-setup-continue
			>
				{next ? `Continue with ${next.title}` : 'Review and finish'}
			</Button>
		{:else if progress.status === 'error'}
			<Button variant="outline" disabled={pending} onclick={load}>Try again</Button>
		{/if}
		<Button variant="ghost" class="ml-auto" disabled={pending} onclick={neverAskAgain}>Never ask again</Button>
	</div>
{/snippet}

{#if resume?.kind === 'setup' && placement === 'menu'}
	<button type="button" class={menuRow} aria-expanded={open} data-setup-resume onclick={() => setOpen(!open)}>
		<CircleDashed class="size-4.5 shrink-0 text-accent-text" aria-hidden="true" />
		Resume setup
	</button>
	{#if open}
		<div class="grid gap-2 px-2 pb-2" aria-busy={pending || undefined}>
			{@render panel()}
		</div>
	{/if}
{:else if resume?.kind === 'setup'}
	<Popover.Root bind:open={() => open, setOpen}>
		<Popover.Trigger>
			{#snippet child({ props })}
				<Button
					{...props}
					variant="outline"
					size="sm"
					class="pointer-coarse:min-w-11"
					aria-label="Resume setup"
					data-setup-resume
				>
					<CircleDashed class="text-accent-text" aria-hidden="true" />
					<span class="hidden sm:inline pointer-coarse:max-lg:hidden">Resume setup</span>
				</Button>
			{/snippet}
		</Popover.Trigger>
		<Popover.Content
			align="end"
			class="w-95 max-w-(--bits-popover-content-available-width)"
			aria-busy={pending || undefined}
		>
			{@render panel()}
		</Popover.Content>
	</Popover.Root>
{:else if newStep && placement === 'menu'}
	<a href={resolve(`/org/${orgUrlSegment}/setup/${newStep.slug}` as '/')} class={menuRow} data-setup-new-feature>
		<span class="mx-1.5 size-2 shrink-0 rounded-full bg-info" aria-hidden="true"></span>
		New: {newStep.title}
	</a>
{:else if newStep}
	<Button
		href={`/org/${orgUrlSegment}/setup/${newStep.slug}`}
		variant="outline"
		size="sm"
		aria-label={`New: ${newStep.title}`}
		data-setup-new-feature
	>
		<span class="size-2 shrink-0 rounded-full bg-info" aria-hidden="true"></span>
		<span class="sm:hidden">New</span>
		<span class="hidden sm:inline">New: {newStep.title}</span>
	</Button>
{/if}
