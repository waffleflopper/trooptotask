<script lang="ts">
	import { Command as CommandPrimitive } from 'bits-ui';
	import { cn } from '$lib/utils.js';
	import { getComboboxContext, getComboboxCommandContext } from './context.js';

	type Props = Omit<CommandPrimitive.InputProps, 'value' | 'child' | 'children'>;

	let {
		ref = $bindable(null),
		class: className,
		placeholder,
		onfocus,
		oninput,
		onkeydown,
		...restProps
	}: Props = $props();

	const context = getComboboxContext();
	const command = getComboboxCommandContext();
</script>

<CommandPrimitive.Input
	bind:ref
	value={context.search}
	data-slot="combobox-chips-input"
	class={cn(
		'placeholder:text-muted-foreground min-h-6 pointer-coarse:min-h-11 min-w-20 flex-1 bg-transparent px-1 text-sm pointer-coarse:text-base outline-none disabled:cursor-not-allowed disabled:opacity-50',
		className
	)}
	placeholder={context.getSelectedValues().length === 0 ? placeholder : ''}
	disabled={context.disabled}
	onfocus={(event) => {
		onfocus?.(event);
		context.setOpen(true);
	}}
	oninput={(event) => {
		oninput?.(event);
		context.setOpen(true);
		context.setSearch(event.currentTarget.value);
	}}
	onkeydown={(event) => {
		onkeydown?.(event);
		if (event.defaultPrevented) return;

		if (!context.open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
			event.preventDefault();
			if (event.key === 'ArrowUp') context.openAtEnd();
			else context.setOpen(true);
			return;
		}

		if (event.key === 'Backspace') {
			context.clearLastValue();
		}

		if (context.open && !context.content?.contains(event.currentTarget)) {
			command.handleKeydown(event);
		}
	}}
	{...restProps}
>
	{#snippet child({ props })}
		<input {...props} value={context.search} aria-expanded={context.open ? 'true' : 'false'} />
	{/snippet}
</CommandPrimitive.Input>
