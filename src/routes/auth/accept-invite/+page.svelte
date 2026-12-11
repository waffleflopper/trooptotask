<script lang="ts">
	import PasswordMfaChallenge from '$features/identity/PasswordMfaChallenge.svelte';
	import PasswordCompletion from '$features/identity/PasswordCompletion.svelte';
	import {
		PASSWORD_HINT,
		passwordMaxLabel,
		passwordRequirements,
		hasPendingPasswordCompletion,
		reconciledPasswordState,
		PASSWORD_MISMATCH_MESSAGE,
		validatePassword
	} from '$features/identity';
	import { Button } from '$lib/components/ui/button';
	import AuthField from '$features/identity/AuthField.svelte';
	import AuthNotice from '$features/identity/AuthNotice.svelte';
	import AuthPasswordToggle from '$features/identity/AuthPasswordToggle.svelte';
	import AuthShell from '$features/identity/AuthShell.svelte';
	import type { PasswordCompletionState } from '$features/identity/contracts';
	let completion = $state<PasswordCompletionState>(null);
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Spinner } from '$lib/components/ui/spinner';
	import { writeAddress } from '$lib/utils/addressWriter';
	import { onMount, onDestroy, tick } from 'svelte';

	const hasSession = $derived(page.data.hasSession);

	let requiresMfa = $state(false);
	let passwordSet = $state(false);
	let password = $state('');
	let confirmPassword = $state('');
	let loading = $state(false);
	let error = $state('');
	let success = $state(false);
	let noPendingInvite = $state(false);
	let setupRequired = $state(false);
	let unavailableInvitations = $state(0);
	let navigationTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(navigationTimer));
	let sessionReady = $state(false);
	let tokenError = $state(false);
	let showPassword = $state(false);
	let showConfirmPassword = $state(false);

	const requirements = $derived(passwordRequirements(password));
	const passwordsMatch = $derived(password === confirmPassword && confirmPassword.length > 0);
	const confirmError = $derived(confirmPassword && !passwordsMatch ? PASSWORD_MISMATCH_MESSAGE : undefined);
	const canSubmit = $derived(requirements.valid && passwordsMatch && !loading);

	async function readJsonResult(response: Response): Promise<{
		ok: boolean;
		error?: string;
		code?: string;
		state?: unknown;
		passwordUpdated?: boolean;
		activated?: boolean;
		unavailable?: number;
	}> {
		try {
			const payload = (await response.json()) as {
				ok?: boolean;
				error?: string;
				code?: string;
				state?: unknown;
				passwordUpdated?: boolean;
				activated?: boolean;
				unavailable?: number;
			};
			return {
				ok: response.ok && payload?.ok === true && payload.error === undefined,
				error: typeof payload?.error === 'string' ? payload.error : undefined,
				code: typeof payload?.code === 'string' ? payload.code : undefined,
				state: payload?.state,
				passwordUpdated: payload?.passwordUpdated === true,
				activated: payload?.activated === true,
				unavailable:
					Number.isSafeInteger(payload?.unavailable) && payload.unavailable! >= 0 ? payload.unavailable : undefined
			};
		} catch {
			return { ok: false };
		}
	}

	onMount(() => {
		// Provider fragments cannot prove whether a session came from an invite.
		if (window.location.hash) {
			void writeAddress({
				url: (url) => {
					url.search = '';
					url.hash = '';
				}
			});
			tokenError = true;
		} else if (hasSession) {
			noPendingInvite = page.data.invitePending === false;
			completion = page.data.passwordCompletion ?? null;
			if (completion === 'complete') {
				completion = null;
				passwordSet = true;
			}
			sessionReady = true;
		} else {
			tokenError = true;
		}
	});

	async function handleSubmit(event: Event) {
		event.preventDefault();
		const form = event.currentTarget as HTMLFormElement;
		if (loading || requiresMfa || passwordSet || completion) return;
		error = '';

		const passwordError = validatePassword(password);
		if (passwordError) {
			error = passwordError;
			return;
		}

		if (password !== confirmPassword) {
			error = PASSWORD_MISMATCH_MESSAGE;
			return;
		}

		loading = true;
		try {
			const updateResponse = await fetch('/api/auth/update-password', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ password })
			});
			if (updateResponse.redirected) {
				await goto(updateResponse.url);
				return;
			}
			const updateResult = await readJsonResult(updateResponse);
			if (updateResult?.code === 'password_reconciliation_required') {
				completion = reconciledPasswordState(updateResult);
				password = confirmPassword = '';
				if (completion !== 'complete') return;
				completion = null;
				passwordSet = true;
				await finalizeInvite();
				return;
			}
			if (hasPendingPasswordCompletion(updateResponse, updateResult)) {
				completion = 'pending';
				password = '';
				confirmPassword = '';
				return;
			}
			if (updateResponse.status === 403 && updateResult.code === 'mfa_required') {
				requiresMfa = true;
				return;
			}
			if (!updateResult.ok) {
				if (updateResponse.status >= 500 || updateResponse.ok) {
					completion = 'started';
					password = confirmPassword = '';
				}
				error = updateResult.error || 'Unable to confirm the password update. Your password may have changed.';
				return;
			}

			passwordSet = true;
			password = '';
			confirmPassword = '';
			await finalizeInvite();
		} catch {
			if (!passwordSet) completion = 'started';
			password = confirmPassword = '';
			error = passwordSet
				? 'Your password is set. We could not finish account activation. Please try again.'
				: 'Unable to confirm the password update. Your password may have changed.';
		} finally {
			loading = false;
			await tick();
			if (passwordSet && !requiresMfa && !success) document.getElementById('finish-activation')?.focus();
			if (error && !passwordSet && !requiresMfa && form.isConnected)
				form.querySelector<HTMLInputElement>('input')?.focus();
		}
	}
	async function finalizeInvite() {
		const response = await fetch('/api/auth/finalize-invite', { method: 'POST' });
		if (response.redirected) {
			await goto(response.url);
			return;
		}
		const result = await readJsonResult(response);
		if (response.status === 403 && result.code === 'invite_not_pending') {
			noPendingInvite = true;
			return;
		}
		setupRequired = result.code === 'setup_required';
		if (response.status === 403 && result.code === 'mfa_required') {
			requiresMfa = true;
			return;
		}
		if (!result.ok || !result.activated || result.unavailable === undefined) {
			error = result.error || 'Your password is set. We could not finish account activation. Please try again.';
			return;
		}
		unavailableInvitations = result.unavailable;
		success = true;
		if (!unavailableInvitations)
			navigationTimer = setTimeout(() => {
				void goto(resolve('/dashboard')).catch(() => {});
			}, 2000);
	}

	async function retryFinalization() {
		if (loading || requiresMfa || !passwordSet || success) return;
		loading = true;
		error = '';
		try {
			await finalizeInvite();
		} catch {
			error = 'Your password is set. We could not finish account activation. Please try again.';
		} finally {
			loading = false;
			await tick();
			if (passwordSet && !requiresMfa && !success) document.getElementById('finish-activation')?.focus();
		}
	}
</script>

<svelte:head>
	<title>Accept Invite - Troop to Task</title>
</svelte:head>

<AuthShell
	eyebrow="Unit Invite"
	headline={["You're invited.", 'Report in.']}
	lede="Set a password from your invite email and your account is ready to use."
	steps={{
		label: 'Invite activation',
		items: [
			{ title: 'Open the invite', detail: 'It lasts 24 hours.' },
			{ title: 'Set a password', detail: 'For every future sign-in.' },
			{ title: 'Start working', detail: 'Your Unit is waiting.' }
		]
	}}
	alternatives={[{ prompt: 'Need to exit?', label: 'Sign out', signOut: true }]}
	panelEyebrow="Invite acceptance"
	panelTitle={noPendingInvite
		? 'No activation pending'
		: success
			? 'Account activated'
			: tokenError
				? 'Invite unavailable'
				: passwordSet
					? 'Finish account activation'
					: sessionReady
						? 'Set your password'
						: 'Verifying invite link'}
	panelDescription={noPendingInvite
		? 'You are signed in. Continue to your dashboard to view your Unit access.'
		: success
			? unavailableInvitations
				? 'Your account is ready. Review the invitation outcome below.'
				: 'Redirecting you to your dashboard.'
			: tokenError
				? 'This invite link can no longer be used.'
				: passwordSet
					? 'Your password is set. Finish activating your account.'
					: sessionReady
						? 'Choose a password that satisfies the current invite policy.'
						: "We're validating the invite token before exposing the activation form."}
>
	<div class="flex flex-col gap-5">
		{#if noPendingInvite}
			<Button href={resolve('/dashboard')} variant="accent" size="lg" class="w-full">Continue to dashboard</Button>
		{:else if success}
			<AuthNotice tone="success" title="Account activated" centered>
				<p>Your password has been set successfully.</p>
				{#if unavailableInvitations}
					<p>
						Some Unit invitations are expired or unavailable. They did not grant membership. Ask the inviting Unit for
						help.
					</p>
				{:else}<p>Redirecting you to the dashboard now.</p>{/if}
			</AuthNotice>
			<Button href={resolve('/dashboard')} variant="accent" size="lg" class="w-full">Continue to dashboard</Button>
		{:else if tokenError}
			<AuthNotice tone="error" title="Invite unavailable" centered>
				<p>This invite link uses an older format or has expired. Request a fresh invite.</p>
				<p><a href={resolve('/auth/renew-invite')}>Need a fresh invite? Renew it here.</a></p>
			</AuthNotice>
		{:else if !sessionReady}
			<div class="flex flex-col items-center gap-3 py-8 text-center text-muted-foreground">
				<Spinner class="text-primary" />
				<p class="m-0 text-sm leading-relaxed">Verifying invite link...</p>
			</div>
		{:else if completion}
			<PasswordCompletion
				state={completion}
				onrestart={async () => {
					completion = null;
					await tick();
					document.getElementById('password')?.focus();
				}}
				oncomplete={async () => {
					completion = null;
					passwordSet = true;
					await tick();
					document.getElementById('finish-activation')?.focus();
				}}
			/>
		{:else if requiresMfa}
			<PasswordMfaChallenge
				hint={passwordSet
					? 'Enter the current 6-digit code from your authenticator app before finishing account activation.'
					: undefined}
				onverified={async () => {
					requiresMfa = false;
					error = '';
					await tick();
					document.getElementById(passwordSet ? 'finish-activation' : 'password')?.focus();
				}}
			/>
		{:else if passwordSet}
			{#if setupRequired}
				<Button href={resolve('/auth/renew-invite')} variant="accent" size="lg" class="w-full"
					>Request an Account Setup Link</Button
				>
			{/if}
			{#if error}<AuthNotice tone="error" message={error} />{/if}
			<Button
				id="finish-activation"
				variant="accent"
				size="lg"
				type="button"
				class="w-full"
				onclick={retryFinalization}
				disabled={loading}
				aria-busy={loading || undefined}
			>
				{#if loading}<Spinner />Finishing activation...{:else}Finish activation{/if}
			</Button>
		{:else}
			{#if error}
				<AuthNotice tone="error" message={error} />
			{/if}

			<form onsubmit={handleSubmit} class="flex flex-col gap-5">
				<AuthField
					label="Password"
					id="password"
					name="password"
					type={showPassword ? 'text' : 'password'}
					bind:value={password}
					required
					hint={PASSWORD_HINT}
				>
					{#snippet action()}
						<AuthPasswordToggle visible={showPassword} onclick={() => (showPassword = !showPassword)} />
					{/snippet}
				</AuthField>

				<ul class="grid gap-2 text-xs leading-normal text-muted-foreground" aria-live="polite">
					<li class={requirements.minLength ? 'text-success-foreground' : undefined}>
						<span class="sr-only">{requirements.minLength ? 'Met: ' : 'Needed: '}</span>At least 12 characters
					</li>
					<li class={requirements.maxLength ? 'text-success-foreground' : undefined}>
						<span class="sr-only">{requirements.maxLength ? 'Met: ' : 'Needed: '}</span>{passwordMaxLabel(password)}
					</li>
					<li class={requirements.uppercase ? 'text-success-foreground' : undefined}>
						<span class="sr-only">{requirements.uppercase ? 'Met: ' : 'Needed: '}</span>One uppercase letter
					</li>
					<li class={requirements.lowercase ? 'text-success-foreground' : undefined}>
						<span class="sr-only">{requirements.lowercase ? 'Met: ' : 'Needed: '}</span>One lowercase letter
					</li>
					<li class={requirements.digit ? 'text-success-foreground' : undefined}>
						<span class="sr-only">{requirements.digit ? 'Met: ' : 'Needed: '}</span>One number
					</li>
				</ul>

				<AuthField
					label="Confirm Password"
					id="confirmPassword"
					name="confirmPassword"
					type={showConfirmPassword ? 'text' : 'password'}
					bind:value={confirmPassword}
					required
					error={confirmError}
					hint={passwordsMatch ? 'Passwords match.' : undefined}
				>
					{#snippet action()}
						<AuthPasswordToggle
							visible={showConfirmPassword}
							onclick={() => (showConfirmPassword = !showConfirmPassword)}
						/>
					{/snippet}
				</AuthField>

				<Button
					variant="accent"
					size="lg"
					type="submit"
					class="w-full"
					disabled={!canSubmit || loading}
					aria-busy={loading || undefined}
					>{#if loading}<Spinner />Setting Password...{:else}Set Password{/if}</Button
				>
			</form>
		{/if}
	</div>
</AuthShell>
