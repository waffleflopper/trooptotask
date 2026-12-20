<script lang="ts">
	import * as AppDialog from '$lib/components/ui/app-dialog';
	import { Button } from '$lib/components/ui/button';
	import * as Combobox from '$lib/components/ui/combobox';

	let {
		onClose,
		onSubmit,
		closeBlocked = false,
		onInteractOutside
	}: {
		onClose: () => void;
		onSubmit: (ids: string[]) => void;
		closeBlocked?: boolean;
		onInteractOutside?: (event: Event) => void;
	} = $props();
	let value = $state<string[]>([]);
	const items = [
		{ value: 'able', label: 'SPC Able' },
		{ value: 'baker', label: 'SGT Baker' }
	];
</script>

<AppDialog.Root {onClose} {closeBlocked}>
	<AppDialog.Content {onInteractOutside}>
		<AppDialog.Header><AppDialog.Title>Start onboarding</AppDialog.Title></AppDialog.Header>
		<AppDialog.Body>
			<Combobox.Root {items} multiple bind:value label="Members" autoHighlight>
				<Combobox.Chips>
					<Combobox.Value>
						{#snippet children(values)}
							{#each values as chip (chip)}<Combobox.Chip value={chip}>{chip}</Combobox.Chip>{/each}
							<Combobox.ChipsInput aria-label="Members" placeholder="Search for members..." />
						{/snippet}
					</Combobox.Value>
				</Combobox.Chips>
				<Combobox.Content>
					<Combobox.List aria-label="Members" />
				</Combobox.Content>
			</Combobox.Root>
		</AppDialog.Body>
		<AppDialog.Footer>
			<Button type="button" onclick={() => onSubmit(value)}>Start onboarding for {value.length}</Button>
		</AppDialog.Footer>
	</AppDialog.Content>
</AppDialog.Root>
