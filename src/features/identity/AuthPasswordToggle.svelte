<script lang="ts">
	import EyeIcon from '@lucide/svelte/icons/eye';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import { Button } from '$lib/components/ui/button';

	interface Props {
		visible: boolean;
		onclick: () => void;
	}

	let { visible, onclick }: Props = $props();
</script>

<Button type="button" variant="ghost" size="icon-sm" {onclick} aria-label={visible ? 'Hide password' : 'Show password'}>
	{#if visible}
		<EyeOffIcon aria-hidden="true" />
	{:else}
		<EyeIcon aria-hidden="true" />
	{/if}
</Button>
