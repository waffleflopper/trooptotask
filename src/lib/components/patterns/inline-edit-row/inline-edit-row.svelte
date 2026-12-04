<script lang="ts">
	import type { Snippet } from 'svelte';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';

	interface Props {
		editing: boolean;
		variant?: 'card' | 'row';
		label: string;
		pending?: 'save' | 'archive' | null;
		error?: string;
		saveDisabled?: boolean;
		onSave: () => void;
		onCancel: () => void;
		onArchive?: () => void;
		display?: Snippet;
		editor: Snippet;
		lead?: Snippet;
		actions?: Snippet;
	}

	let {
		editing,
		variant = 'card',
		label,
		pending = null,
		error = '',
		saveDisabled = false,
		onSave,
		onCancel,
		onArchive,
		display,
		editor,
		lead,
		actions
	}: Props = $props();

	function cancelOnEscape(node: HTMLElement) {
		function onkeydown(event: KeyboardEvent) {
			if (event.key !== 'Escape' || event.defaultPrevented) return;
			event.preventDefault();
			onCancel();
		}
		node.addEventListener('keydown', onkeydown);
		return () => node.removeEventListener('keydown', onkeydown);
	}
</script>

{#if editing}
	<form
		data-slot="inline-edit-row"
		aria-label={label}
		class={['grid gap-3', variant === 'card' && 'rounded-md border bg-muted/40 p-3']}
		{@attach cancelOnEscape}
		onsubmit={(event) => {
			event.preventDefault();
			onSave();
		}}
	>
		{@render editor()}
		<div class="flex flex-wrap items-center justify-between gap-3">
			<div class="flex flex-wrap items-center gap-3">
				{@render lead?.()}
				{#if onArchive}
					<Button
						type="button"
						variant="link"
						size="sm"
						class="text-muted-foreground"
						disabled={pending !== null}
						onclick={onArchive}
					>
						Archive
					</Button>
				{/if}
			</div>
			<div class="flex flex-wrap items-center gap-2">
				{@render actions?.()}
				<Button type="button" variant="outline" size="sm" onclick={onCancel}>Cancel</Button>
				<Button type="submit" size="sm" disabled={pending !== null || saveDisabled}
					>{pending === 'save' ? 'Saving...' : 'Save'}</Button
				>
			</div>
		</div>
		{#if error}
			<Alert.Root variant="destructive"><Alert.Description>{error}</Alert.Description></Alert.Root>
		{/if}
	</form>
{:else}
	{@render display?.()}
{/if}
