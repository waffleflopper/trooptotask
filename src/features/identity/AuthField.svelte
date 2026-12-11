<script lang="ts">
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import * as InputGroup from '$lib/components/ui/input-group';
	import { Textarea } from '$lib/components/ui/textarea';
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';

	type InputElement = 'input' | 'textarea';

	interface Props {
		label: string;
		id: string;
		inputElement?: InputElement;
		name?: string;
		type?: string;
		placeholder?: string;
		value?: string;
		required?: boolean;
		error?: string;
		hint?: string;
		disabled?: boolean;
		rows?: number;
		optional?: boolean;
		children?: Snippet;
		action?: Snippet;
		labelAction?: Snippet;
		oninput?: (event: Event) => void;
		autocomplete?: HTMLInputAttributes['autocomplete'];
		inputmode?: 'none' | 'text' | 'tel' | 'url' | 'email' | 'numeric' | 'decimal' | 'search';
		maxlength?: number;
		'data-testid'?: string;
	}

	let {
		label,
		id,
		inputElement = 'input',
		name,
		type = 'text',
		placeholder,
		value = $bindable(''),
		required = false,
		error,
		hint,
		disabled = false,
		rows = 3,
		optional = false,
		children,
		action,
		labelAction,
		oninput,
		autocomplete,
		inputmode,
		maxlength,
		'data-testid': dataTestId
	}: Props = $props();

	const errorId = $derived(`${id}-error`);
	const hintId = $derived(`${id}-hint`);
	const describedBy = $derived(error ? errorId : hint ? hintId : undefined);
</script>

<Field.Root data-invalid={error ? 'true' : undefined} class="relative">
	<div class="flex items-baseline justify-between gap-4">
		<Field.Label for={id}><span class="eyebrow text-foreground">{label}</span></Field.Label>
		{#if optional}
			<span class="eyebrow">Optional</span>
		{/if}
	</div>

	{#if children}
		<div class="relative">
			{@render children()}
			{@render action?.()}
		</div>
	{:else if inputElement === 'textarea'}
		<Textarea
			{id}
			{name}
			{placeholder}
			{disabled}
			{required}
			{rows}
			aria-invalid={error ? true : undefined}
			aria-describedby={describedBy}
			bind:value
			{oninput}
			data-testid={dataTestId}
		/>
	{:else}
		{#if action}
			<InputGroup.Root>
				<InputGroup.Input
					{id}
					{name}
					{type}
					{placeholder}
					{disabled}
					{required}
					{autocomplete}
					{inputmode}
					{maxlength}
					aria-invalid={error ? true : undefined}
					aria-describedby={describedBy}
					bind:value
					{oninput}
					data-testid={dataTestId}
				/>
				<InputGroup.Addon align="inline-end">{@render action()}</InputGroup.Addon>
			</InputGroup.Root>
		{:else}
			<Input
				{id}
				{name}
				{type}
				{placeholder}
				{disabled}
				{required}
				{autocomplete}
				{inputmode}
				{maxlength}
				aria-invalid={error ? true : undefined}
				aria-describedby={describedBy}
				bind:value
				{oninput}
				data-testid={dataTestId}
			/>
		{/if}
	{/if}

	{#if labelAction}
		<div class="absolute -top-0.5 right-0 w-fit!">{@render labelAction()}</div>
	{/if}

	{#if error}
		<Field.Error id={errorId}>{error}</Field.Error>
	{:else if hint}
		<Field.Description id={hintId}>
			<span class="flex gap-2">
				<span class="mt-1.75 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true"></span>
				{hint}
			</span>
		</Field.Description>
	{/if}
</Field.Root>
