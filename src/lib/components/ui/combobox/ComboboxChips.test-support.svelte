<script lang="ts">
	import * as Combobox from '$lib/components/ui/combobox';

	let { value = [] }: { value?: string[] } = $props();
	const items = [
		{ value: 'medic', label: 'Medic' },
		{ value: 'driver', label: 'Driver' },
		{ value: 'sniper', label: 'Sniper' }
	];
</script>

<Combobox.Root {items} {value} multiple label="Roles">
	<Combobox.Chips>
		<Combobox.ChipsInput aria-label="Roles" />
	</Combobox.Chips>
	<Combobox.Content>
		<Combobox.List aria-label="Roles" />
	</Combobox.Content>
</Combobox.Root>
