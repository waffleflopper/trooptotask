<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import { Spinner } from '$lib/components/ui/spinner';
	import AuthField from '$features/identity/AuthField.svelte';
	import AuthNotice from '$features/identity/AuthNotice.svelte';
	import AuthPasswordToggle from '$features/identity/AuthPasswordToggle.svelte';
	import AuthShell from '$features/identity/AuthShell.svelte';
	import PasskeySignIn from '$features/identity/PasskeySignIn.svelte';
	import { onDestroy } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { settleAction } from '$lib/web/settleAction';

	let { form, data } = $props();
	let loading = $state(false);
	let passkeyBusy = $state(false);
	let showPassword = $state(false);
	let transportError = $state('');
	let active = true;
	onDestroy(() => {
		active = false;
	});
	// A browser keeps the visited fragment across the sign-in redirect but never sends it to the server.
	const carriedNext = $derived.by(() => {
		const nextPath = form?.nextPath ?? data.nextPath;
		if (!nextPath) return '';
		return nextPath.includes('#') ? nextPath : `${nextPath}${page.url.hash}`;
	});
</script>

<svelte:head>
	<title>Sign In - Troop to Task</title>
</svelte:head>

<AuthShell
	eyebrow="Account Access"
	headline={['Report in.', "See who's ready."]}
	lede="Your unit's availability, training and in-processing are waiting on the other side."
	panelEyebrow="Existing account"
	panelTitle="Sign in"
	panelDescription="Use the email and password tied to your account."
	alternatives={[
		{ prompt: 'Setup link expired?', label: 'Request a fresh one', href: resolve('/auth/renew-invite') },
		{ prompt: 'Unit not on TroopToTask?', label: 'Request access', href: resolve('/auth/request-access') }
	]}
>
	<div class="flex flex-col gap-5">
		<AuthNotice tone="warning" title="DHA network access">
			<p>
				We are aware that DHA networks are currently placing trooptotask.org in a 'read only' mode and blocking keyboard
				input. This appears to be due to automated DHA security systems incorrectly flagging TroopToTask's login page as
				a phishing attempt. We are working to correct this error. TroopToTask remains functional when using your own
				personal device or standard Army NIPR.
			</p>
		</AuthNotice>

		{#if data.authLinkError}
			<AuthNotice tone="error" message={data.authLinkError} />
		{/if}

		{#if data.reauth}
			<AuthNotice
				tone="info"
				message={data.passkeys
					? 'Sign in again with your password or passkey to confirm your identity and continue.'
					: 'Re-enter your password to confirm your identity and continue.'}
			/>
		{/if}

		{#if transportError || form?.error}
			<AuthNotice tone="error" message={transportError || form?.error || ''} />
		{/if}

		<form
			method="POST"
			action="?/login"
			use:enhance={({ cancel, submitter }) => {
				if (loading || passkeyBusy) {
					cancel();
					return;
				}
				transportError = '';
				loading = true;
				return (outcome) =>
					settleAction(outcome, {
						isCurrent: () => active,
						reset: false,
						settled: (error) => {
							transportError = error ?? '';
							loading = false;
						},
						focus: () => [submitter, document.getElementById('email')]
					});
			}}
			class="flex flex-col gap-8"
		>
			<input type="hidden" name="next" value={carriedNext} />

			<div class="flex flex-col gap-5">
				<AuthField
					label="Email Address"
					id="email"
					name="email"
					type="email"
					disabled={loading}
					value={form?.email ?? ''}
					required
					autocomplete="email"
					data-testid="login-email"
				/>

				<AuthField
					label="Password"
					id="password"
					name="password"
					type={showPassword ? 'text' : 'password'}
					disabled={loading}
					required
					autocomplete="current-password"
					data-testid="login-password"
				>
					{#snippet labelAction()}
						<a
							href={resolve('/auth/forgot-password')}
							class="text-sm leading-4.5 text-foreground underline decoration-1 underline-offset-4"
						>
							Forgot password?
						</a>
					{/snippet}
					{#snippet action()}
						<AuthPasswordToggle visible={showPassword} onclick={() => (showPassword = !showPassword)} />
					{/snippet}
				</AuthField>
			</div>

			<Button
				data-testid="login-submit"
				variant="accent"
				size="lg"
				type="submit"
				class="w-full"
				disabled={loading || passkeyBusy}
				aria-busy={loading || undefined}
				>{#if loading}<Spinner />Signing In...{:else}Sign In{/if}</Button
			>
		</form>

		{#if data.passkeys}
			<PasskeySignIn next={carriedNext} disabled={loading} bind:busy={passkeyBusy} />
		{/if}
	</div>
</AuthShell>
