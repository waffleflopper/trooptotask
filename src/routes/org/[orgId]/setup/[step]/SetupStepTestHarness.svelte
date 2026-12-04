<script lang="ts">
	import { untrack } from 'svelte';
	import { SetupFlow, setSetupFlow } from '$features/organization';
	import Page from './+page.svelte';
	import type { PageData } from './$types';

	let {
		source,
		navigate
	}: { source: ConstructorParameters<typeof SetupFlow>[0]; navigate: (href: string) => Promise<void> } = $props();

	setSetupFlow(untrack(() => new SetupFlow(source, navigate)));
</script>

<Page data={{ orgName: '' } as PageData} />
