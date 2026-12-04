<script lang="ts" generics="T">
	import { tick, type Snippet } from 'svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import { Spinner } from '$lib/components/ui/spinner/index.js';
	import { cn } from '$lib/utils.js';
	import type { FieldDraft } from './field-draft.svelte';
	import Status from './draft-field-status.svelte';

	type FieldAria = { 'aria-describedby': string; 'aria-invalid': true | undefined };

	let {
		draft,
		id,
		name,
		was,
		save,
		inlineStatus = true,
		field,
		children
	}: {
		draft: FieldDraft<T>;
		id: string;
		name: string;
		was: string;
		save: (value: T) => Promise<void>;
		inlineStatus?: boolean;
		field: Snippet<[FieldAria]>;
		children?: Snippet;
	} = $props();

	const aria = $derived<FieldAria>({
		'aria-describedby': draft.error ? `${id}-sentence ${id}-error` : `${id}-sentence`,
		'aria-invalid': draft.error ? true : undefined
	});

	let form = $state<HTMLFormElement>();

	async function keepFocusInField() {
		await tick();
		if (document.activeElement === document.body) form?.querySelector('input')?.focus();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		await draft.save(save);
		await keepFocusInField();
	}

	function undo() {
		draft.undo();
		void keepFocusInField();
	}
</script>

<form
	bind:this={form}
	data-slot="draft-field"
	data-changed={draft.changed || undefined}
	class={cn(
		'grid gap-x-4 gap-y-2.5 rounded-sm border bg-muted px-3.5 py-3 md:flex md:flex-wrap md:items-center',
		draft.changed ? 'border-warning/60' : 'border-border'
	)}
	novalidate
	onsubmit={submit}
>
	<div class="flex shrink-0 items-center gap-3">{@render field(aria)}</div>
	<div id="{id}-sentence" class="min-w-0 flex-1 text-sm text-foreground">{@render children?.()}</div>
	{#if inlineStatus || draft.changed}
		<div class="flex shrink-0 flex-wrap items-center gap-2">
			{#if inlineStatus}<Status {draft} {was} />{/if}
			{#if draft.changed}
				<Button type="button" size="sm" variant="ghost" onclick={undo} disabled={draft.saving}>
					Undo <span class="sr-only">{name} change</span>
				</Button>
				<Button type="submit" size="sm" aria-disabled={draft.saving || undefined} aria-busy={draft.saving || undefined}>
					{#if draft.saving}<Spinner />{/if}
					{draft.saving ? 'Saving...' : 'Save'} <span class="sr-only">{name}</span>
				</Button>
			{/if}
		</div>
	{/if}
	{#if draft.error}
		<Field.Error id="{id}-error" class="basis-full">{draft.error}</Field.Error>
	{/if}
</form>
