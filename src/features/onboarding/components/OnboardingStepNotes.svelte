<script lang="ts">
	import type { OnboardingPageContext } from '../contexts/OnboardingPageContext.svelte';
	import { formatTimestamp } from '../contexts/OnboardingPageContext.svelte';
	import type { OnboardingStepProgress } from '../onboarding.types';
	import { Button } from '$lib/components/ui/button';
	import { Textarea } from '$lib/components/ui/textarea';
	import { NoteDraft } from './noteDraft.svelte';

	interface Props {
		ctx: OnboardingPageContext;
		step: OnboardingStepProgress;
		canManage: boolean;
		latestOnly?: boolean;
		draft?: NoteDraft;
	}

	let { ctx, step, canManage, latestOnly = false, draft = new NoteDraft() }: Props = $props();

	const notes = $derived(latestOnly ? step.notes.slice(-1) : step.notes);
</script>

{#if notes.length > 0}
	<ul class="grid gap-2" aria-label={`${step.stepName} notes`}>
		{#each notes as note, index (index)}
			<li class="grid gap-0.5">
				<p class="text-sm italic wrap-anywhere text-foreground">{note.text}</p>
				<p class="font-mono text-xs wrap-anywhere text-muted-foreground">
					{ctx.noteAuthorName(note.userId)} · {formatTimestamp(note.timestamp)}
				</p>
			</li>
		{/each}
	</ul>
{/if}
{#if canManage}
	{@const note = draft.steps[step.id]}
	{#if note}
		<form
			class="grid gap-2"
			onsubmit={(event) => {
				event.preventDefault();
				void draft.save(step, ctx.handleAddNote.bind(ctx));
			}}
		>
			<Textarea bind:value={note.text} aria-label={`Note for ${step.stepName}`} rows={2} />
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" size="sm" disabled={note.saving} onclick={() => draft.cancel(step.id)}
					>Cancel</Button
				>
				<Button type="submit" size="sm" disabled={note.saving || !note.text.trim()}>Save note</Button>
			</div>
		</form>
	{:else}
		<Button variant="link" size="none" class="justify-self-end" onclick={() => draft.open(step.id)}>Add note</Button>
	{/if}
{/if}
