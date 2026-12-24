<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import Fingerprint from '@lucide/svelte/icons/fingerprint';
	import { goto } from '$app/navigation';
	import { Button } from '$lib/components/ui/button';
	import { Separator } from '$lib/components/ui/separator';
	import { Spinner } from '$lib/components/ui/spinner';
	import AuthNotice from './AuthNotice.svelte';
	import { getPasskey, passkeyRequest, passkeysSupported, type PasskeyRequestOptions } from './passkeyBrowser';

	// `busy` is bindable so the page can hold its password form while this sign-in is pending.
	let {
		next,
		disabled = false,
		busy = $bindable(false)
	}: { next: string; disabled?: boolean; busy?: boolean } = $props();

	let supported = $state(false);
	let error = $state('');
	let button = $state<HTMLButtonElement | null>(null);
	let active = true;
	// The browser keeps a prompt open after the page is gone, and refuses the next one until it closes.
	const leaving = new AbortController();
	onMount(() => {
		supported = passkeysSupported();
	});
	onDestroy(() => {
		active = false;
		leaving.abort();
	});

	async function signIn() {
		if (busy) return;
		busy = true;
		error = '';
		try {
			const started = await passkeyRequest<{ challengeId: string; options: PasskeyRequestOptions }>(
				'/api/auth/passkey/sign-in/options',
				'POST',
				{},
				() => active
			);
			// Someone who has left this page gets no prompt and is not moved.
			if (!active) return;
			if (!started.ok) {
				error = started.error;
				return;
			}
			const credential = await getPasskey(started.data.options, leaving.signal);
			if (!credential || !active) return;
			const finished = await passkeyRequest<{ redirectTo: string }>(
				'/api/auth/passkey/sign-in/verify',
				'POST',
				{ challengeId: started.data.challengeId, credential, next },
				() => active
			);
			// An accepted sign-in stands, because its cookies are already set. They stay on the page they chose.
			if (!active) return;
			if (!finished.ok) {
				error = finished.error;
				return;
			}
			await goto(finished.data.redirectTo, { invalidateAll: true });
		} catch {
			error = "That passkey didn't work. Sign in with your password instead.";
		} finally {
			busy = false;
			await tick();
			// Disabling the button drops focus, so hand it back to whoever cancelled or was refused.
			if (active && document.activeElement === document.body) button?.focus();
		}
	}
</script>

{#if supported}
	<div class="flex flex-col gap-4">
		<div class="flex items-center gap-3" aria-hidden="true">
			<Separator class="flex-1" />
			<span class="eyebrow">or</span>
			<Separator class="flex-1" />
		</div>
		{#if error}
			<AuthNotice tone="error" message={error} />
		{/if}
		<Button
			bind:ref={button}
			type="button"
			variant="outline"
			size="lg"
			class="w-full"
			onclick={signIn}
			disabled={busy || disabled}
			aria-busy={busy || undefined}
			aria-describedby="passkey-sign-in-hint"
			data-testid="login-passkey"
		>
			{#if busy}<Spinner />{:else}<Fingerprint aria-hidden="true" />{/if}
			Sign in with a passkey
		</Button>
		<p id="passkey-sign-in-hint" class="text-center text-sm text-muted-foreground">
			Uses Face ID, your fingerprint or your screen lock. Add one under Sign-in &amp; security.
		</p>
	</div>
{/if}
