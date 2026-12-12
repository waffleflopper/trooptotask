<script lang="ts">
	import type { Snippet } from 'svelte';
	import * as Alert from '$lib/components/ui/alert';

	let { children }: { children: Snippet } = $props();
</script>

<Alert.Root role="note">
	<Alert.Description>{@render children()}</Alert.Description>
</Alert.Root>
