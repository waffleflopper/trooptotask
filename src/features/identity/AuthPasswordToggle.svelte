<script lang="ts">
	import EyeIcon from '@lucide/svelte/icons/eye';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import * as InputGroup from '$lib/components/ui/input-group';

	interface Props {
		visible: boolean;
		onclick: () => void;
	}

	let { visible, onclick }: Props = $props();
</script>

<InputGroup.Button size="icon-xs" {onclick} aria-label={visible ? 'Hide password' : 'Show password'}>
	{#if visible}
		<EyeOffIcon aria-hidden="true" />
	{:else}
		<EyeIcon aria-hidden="true" />
	{/if}
</InputGroup.Button>
