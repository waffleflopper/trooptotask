<script lang="ts">
	import { resolve } from '$app/paths';
	import PublicBand from './PublicBand.svelte';
	import { Button } from '$lib/components/ui/button';

	interface Props {
		signedIn?: boolean;
	}

	let { signedIn = false }: Props = $props();

	const cta = $derived(
		signedIn
			? { href: resolve('/dashboard?show=all'), label: 'Go to Dashboard' }
			: { href: resolve('/auth/request-access'), label: 'Request Access' }
	);
</script>

<PublicBand
	lines={['Less admin. More training.', "That's readiness."]}
	copy="Request reviewed access for your unit. We set up your structure with you, import your roster and train your team leads."
>
	{#snippet action()}
		<Button href={cta.href} variant="accent" size="lg">{cta.label}</Button>
	{/snippet}
</PublicBand>
