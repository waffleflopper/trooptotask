<script lang="ts">
	import type { Snippet } from 'svelte';
	import * as Sheet from '$lib/components/ui/sheet';
	import ComboboxSearch from './combobox-search.svelte';
	import { getComboboxContext, getComboboxCommandContext } from './context.js';

	let { children }: { children?: Snippet } = $props();

	const context = getComboboxContext();
	const command = getComboboxCommandContext();
	let commandElement = $state<HTMLDivElement | null>(null);

	// A chips field searches from outside the popup. The sheet covers it, so the sheet brings its own search.
	const chips = $derived(context.anchor?.dataset.slot === 'combobox-chips');
	const title = $derived(
		Sheet.controlName(context.anchor?.querySelector<HTMLElement>('[aria-haspopup="listbox"], input'), 'Choose')
	);

	function focusPicker(event: Event) {
		event.preventDefault();
		// Tapping a chips field means typing. Tapping a button field means browsing: keep the keyboard down.
		const search = chips ? commandElement?.querySelector<HTMLInputElement>('input:not(:disabled)') : null;
		(search ?? commandElement)?.focus({ preventScroll: true });
	}

	function returnFocus(event: Event) {
		event.preventDefault();
		const anchor = context.anchor;
		if (!anchor) return;
		if (!chips) {
			anchor.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
			return;
		}
		// Focusing the chips input would open the sheet again, so the field around it takes the focus.
		anchor.tabIndex = -1;
		anchor.addEventListener('blur', () => anchor.removeAttribute('tabindex'), { once: true });
		anchor.focus({ preventScroll: true });
	}
</script>

<Sheet.Root bind:open={() => context.open, context.setOpen}>
	<Sheet.PickerContent
		bind:ref={() => context.content, context.setContent}
		{title}
		class="data-[side=bottom]:h-[85dvh]"
		onOpenAutoFocus={focusPicker}
		onCloseAutoFocus={returnFocus}
	>
		<div
			{...command.props}
			bind:this={commandElement}
			class="flex min-h-0 flex-1 flex-col px-2 outline-none [&_[data-slot=command-list]]:max-h-none [&_[data-slot=command-list]]:flex-1"
		>
			{#if chips}
				<!-- The chips input is under the sheet, so this search takes its Backspace. -->
				<ComboboxSearch
					onkeydown={(event) => {
						if (event.key === 'Backspace') context.clearLastValue();
					}}
				/>
			{/if}
			{@render children?.()}
		</div>
	</Sheet.PickerContent>
</Sheet.Root>
