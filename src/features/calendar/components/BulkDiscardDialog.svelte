<script lang="ts">
	import { ConfirmDialog } from '$lib/components/ui/confirm-dialog';
	import type { confirmDiscard } from '$lib/web/unsavedWork.svelte';

	let { discard }: { discard: ReturnType<typeof confirmDiscard> } = $props();
</script>

{#if discard.open}
	<ConfirmDialog
		title="Discard your picks?"
		message="What you picked here has not been applied. Leaving discards it."
		confirmLabel="Discard and leave"
		cancelLabel="Keep editing"
		onConfirm={discard.confirm}
		onCancel={discard.cancel}
	/>
{/if}
