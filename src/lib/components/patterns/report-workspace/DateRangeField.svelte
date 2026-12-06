<script module lang="ts">
	export interface DateRangePreset {
		id: string;
		label: string;
		getRange: () => { start: string; end: string };
	}
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
	import { DatePicker } from '$lib/components/ui/date-picker/index.js';
	import * as Field from '$lib/components/ui/field/index.js';

	interface Props {
		start: string;
		end: string;
		presets?: DateRangePreset[];
		onCustom?: () => void;
	}

	let { start = $bindable(), end = $bindable(), presets = [], onCustom }: Props = $props();
	const id = $props.id();

	function applyPreset(preset: DateRangePreset) {
		const range = preset.getRange();
		start = range.start;
		end = range.end;
	}

	function handleCustomChange() {
		onCustom?.();
	}
</script>

<div class="grid gap-2">
	<div class="grid min-w-0 gap-2 sm:grid-cols-2">
		<Field.Root>
			<Field.Label for="{id}-start">Start</Field.Label>
			<DatePicker
				id="{id}-start"
				bind:value={start}
				onValueChange={handleCustomChange}
				placeholder="Select start date"
			/>
		</Field.Root>
		<Field.Root>
			<Field.Label for="{id}-end">End</Field.Label>
			<DatePicker id="{id}-end" bind:value={end} onValueChange={handleCustomChange} placeholder="Select end date" />
		</Field.Root>
	</div>

	{#if presets.length > 0}
		<div class="flex flex-wrap gap-1">
			{#each presets as preset (preset.id)}
				<Button type="button" variant="outline" size="sm" onclick={() => applyPreset(preset)}>
					{preset.label}
				</Button>
			{/each}
		</div>
	{/if}
</div>
