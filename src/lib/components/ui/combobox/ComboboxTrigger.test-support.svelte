<script lang="ts">
	import * as Combobox from '$lib/components/ui/combobox';

	let { value = '' }: { value?: string } = $props();
	const items = [
		{ value: 'spc', label: 'SPC' },
		{ value: 'sgt', label: 'SGT' },
		{ value: 'ssg', label: 'SSG' }
	];
</script>

<Combobox.Root {items} {value} label="Rank">
	<Combobox.Trigger aria-label="Rank" placeholder="Choose a rank" />
	<Combobox.Content>
		<Combobox.List aria-label="Rank" />
	</Combobox.Content>
</Combobox.Root>
