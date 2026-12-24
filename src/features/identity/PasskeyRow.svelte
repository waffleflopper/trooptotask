<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import * as Alert from '$lib/components/ui/alert/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Spinner } from '$lib/components/ui/spinner/index.js';
	import * as PageShell from '$lib/components/patterns/page-shell/index.js';
	import { formatDisplayDate } from '$lib/utils/dates';
	import CodeField from './CodeField.svelte';
	import type { PasskeyList, PasskeySummary } from './contracts';
	import {
		createPasskey,
		passkeyRequest,
		passkeysSupported,
		type PasskeyCreationOptions,
		type PasskeyReply
	} from './passkeyBrowser';

	let { passkeys, hasTwoFactor }: { passkeys: PasskeyList; hasTwoFactor: boolean | null } = $props();

	type Editing = { kind: 'add' } | { kind: 'rename' | 'remove'; id: string } | null;

	let editing = $state<Editing>(null);
	let busy = $state(false);
	let password = $state('');
	let code = $state('');
	let name = $state('');
	let proofError = $state('');
	let error = $state('');
	let notice = $state('');
	// Kept after the proof so a closed or blocked prompt can be opened again without asking twice.
	let approved = $state<{ ticket: string; options: PasskeyCreationOptions } | null>(null);
	let askedFor = $state<'password' | 'code' | null>(null);
	let supported = $state(true);
	let row = $state<HTMLElement | null>(null);
	let active = true;
	// The browser keeps a prompt open after the page is gone, and refuses the next one until it closes.
	const leaving = new AbortController();

	const proof = $derived(askedFor ?? (hasTwoFactor ? 'code' : 'password'));
	const proofReady = $derived(proof === 'code' ? code.length === 6 : password.length > 0);
	const proofBody = () => (proof === 'code' ? { code } : { password });

	onMount(() => {
		supported = passkeysSupported();
	});
	onDestroy(() => {
		active = false;
		leaving.abort();
	});

	function reset() {
		password = code = name = proofError = error = '';
		approved = null;
		askedFor = null;
	}

	const trigger = (target: Editing) =>
		row?.querySelector<HTMLElement>(
			target?.kind === 'add' ? '[data-passkey="add"]' : `[data-passkey="${target?.kind}-${target?.id}"]`
		);

	async function open(next: NonNullable<Editing>, current = '') {
		// The pending request still owns the panel's state and will report into it.
		if (busy) return;
		reset();
		notice = '';
		editing = next;
		name = current;
		await tick();
		row?.querySelector<HTMLElement>('form input:not([type=hidden])')?.focus();
	}

	async function close() {
		const previous = editing;
		editing = null;
		reset();
		await tick();
		trigger(previous)?.focus();
	}

	function refuse(reply: Extract<PasskeyReply<unknown>, { ok: false }>) {
		if (reply.proof) {
			askedFor = reply.proof;
			proofError = reply.error;
			password = code = '';
		} else error = reply.error;
	}

	async function finish(message: string) {
		editing = null;
		reset();
		notice = message;
		await invalidateAll();
		// The triggers are disabled while busy, and a disabled button cannot take focus.
		busy = false;
		await tick();
		row?.querySelector<HTMLElement>('[data-passkey="add"]')?.focus();
	}

	async function add() {
		if (!approved) {
			const started = await passkeyRequest<NonNullable<typeof approved>>(
				'/api/account/passkeys/options',
				'POST',
				proofBody(),
				() => active
			);
			if (!started.ok) return refuse(started);
			approved = started.data;
			password = code = '';
		}
		const { ticket, options } = approved;
		// The person may have left while the options were on their way.
		if (!active) return;
		let credential;
		try {
			credential = await createPasskey(options, leaving.signal);
		} catch (cause) {
			// Trying again cannot help a device that already holds one.
			if (cause instanceof DOMException && cause.name === 'InvalidStateError')
				return finish('This device already has a passkey for your account.');
			error = 'This device could not create a passkey.';
			return;
		}
		if (!credential) return;
		const saved = await passkeyRequest('/api/account/passkeys', 'POST', { ticket, credential }, () => active);
		if (saved.ok) return finish('Passkey added.');
		approved = null;
		refuse(saved);
	}

	async function rename(id: string) {
		const saved = await passkeyRequest(`/api/account/passkeys/${id}`, 'PATCH', { name }, () => active);
		if (saved.ok) return finish('Passkey renamed.');
		refuse(saved);
	}

	async function remove(id: string) {
		const removed = await passkeyRequest(`/api/account/passkeys/${id}`, 'DELETE', proofBody(), () => active);
		if (removed.ok) return finish("Passkey removed. You can also delete it in your device's password settings.");
		refuse(removed);
	}

	async function submit(event: SubmitEvent, action: () => Promise<void>) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		proofError = error = '';
		try {
			await action();
		} finally {
			busy = false;
			await tick();
			if (editing && (proofError || error || approved))
				row?.querySelector<HTMLElement>(proofError ? 'form input:not([type=hidden])' : 'form [type=submit]')?.focus();
		}
	}

	const history = (passkey: PasskeySummary) =>
		`Added ${formatDisplayDate(passkey.createdAt)} · ${
			passkey.lastUsedAt ? `Last used ${formatDisplayDate(passkey.lastUsedAt)}` : 'Not used yet'
		}`;
</script>

{#snippet proofField()}
	{#if proof === 'code'}
		<CodeField
			id="passkey-code"
			label="Authenticator code"
			size="compact"
			bind:value={code}
			error={proofError}
			disabled={busy}
		/>
	{:else}
		<Field.Root data-invalid={proofError ? true : undefined}>
			<Field.Label for="passkey-password"><span class="eyebrow">Current password</span></Field.Label>
			<Input
				id="passkey-password"
				type="password"
				autocomplete="current-password"
				aria-invalid={proofError ? true : undefined}
				aria-describedby={proofError ? 'passkey-password-error' : undefined}
				bind:value={password}
				disabled={busy}
			/>
			{#if proofError}<Field.Error id="passkey-password-error">{proofError}</Field.Error>{/if}
		</Field.Root>
	{/if}
{/snippet}

{#snippet actions(label: string, ready: boolean, variant: 'default' | 'destructive')}
	{#if error}
		<Alert.Root variant="destructive">
			<Alert.Description>{error}</Alert.Description>
		</Alert.Root>
	{/if}
	<div class="flex flex-wrap justify-end gap-2">
		<Button type="button" variant="outline" size="sm" onclick={close} disabled={busy}>Cancel</Button>
		<Button type="submit" size="sm" {variant} disabled={busy || !ready}>
			{#if busy}<Spinner />{/if}
			{label}
		</Button>
	</div>
{/snippet}

<PageShell.FactRow
	variant="display"
	stackBelow="xl"
	label="Passkeys"
	description="Sign in with Face ID, Touch ID, your fingerprint or your screen lock. Your password keeps working."
	data-account-row="passkeys"
>
	<div bind:this={row} class="grid grid-cols-1 gap-3">
		{#if passkeys.status === 'unavailable'}
			<div class="flex flex-wrap items-center gap-4">
				<p class="min-w-0 grow basis-40 text-sm text-muted-foreground">Unable to load your passkeys.</p>
				<Button type="button" variant="outline" size="sm" onclick={() => invalidateAll()}>Retry</Button>
			</div>
		{:else}
			{#if passkeys.passkeys.length === 0}
				<p class="text-xl font-semibold">No passkeys yet</p>
			{:else}
				<ul class="divide-y divide-border">
					{#each passkeys.passkeys as passkey (passkey.id)}
						{@const panel = editing && editing.kind !== 'add' && editing.id === passkey.id ? editing.kind : null}
						<li class="grid grid-cols-1 gap-3 py-3 first:pt-0 last:pb-0">
							<div class="flex flex-wrap items-center gap-3">
								<div class="min-w-0 grow basis-40">
									<p class="text-xl font-semibold wrap-anywhere">{passkey.name}</p>
									<p class="font-mono text-xs text-muted-foreground">{history(passkey)}</p>
								</div>
								{#if !panel}
									<div class="flex flex-wrap gap-2">
										<Button
											type="button"
											variant="outline"
											size="sm"
											data-passkey="rename-{passkey.id}"
											disabled={busy}
											onclick={() => open({ kind: 'rename', id: passkey.id }, passkey.name)}
										>
											Rename <span class="sr-only">{passkey.name}</span>
										</Button>
										<Button
											type="button"
											variant="destructive"
											size="sm"
											data-passkey="remove-{passkey.id}"
											disabled={busy}
											onclick={() => open({ kind: 'remove', id: passkey.id })}
										>
											Remove <span class="sr-only">{passkey.name}</span>
										</Button>
									</div>
								{/if}
							</div>
							{#if panel === 'rename'}
								<form
									class="grid grid-cols-1 gap-3"
									aria-label="Rename {passkey.name}"
									onsubmit={(event) => submit(event, () => rename(passkey.id))}
								>
									<Field.Root>
										<Field.Label for="passkey-name"><span class="eyebrow">Passkey name</span></Field.Label>
										<Input id="passkey-name" required maxlength={120} bind:value={name} disabled={busy} />
									</Field.Root>
									{@render actions('Save name', name.trim().length > 0, 'default')}
								</form>
							{:else if panel === 'remove'}
								<form
									class="grid grid-cols-1 gap-3"
									aria-label="Remove {passkey.name}"
									onsubmit={(event) => submit(event, () => remove(passkey.id))}
								>
									<p class="text-sm text-muted-foreground">
										After this, {passkey.name} can't sign in. Confirm it's you to remove it.
									</p>
									{@render proofField()}
									{@render actions('Remove passkey', proofReady, 'destructive')}
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if notice}
				<p role="status" class="text-sm text-muted-foreground">{notice}</p>
			{/if}
			{#if editing?.kind === 'add'}
				<form class="grid grid-cols-1 gap-3" aria-label="Add a passkey" onsubmit={(event) => submit(event, add)}>
					{#if !approved}
						{@render proofField()}
					{:else if !error}
						<p role="status" class="text-sm text-muted-foreground">
							Follow your device's prompt. If you closed it, try again.
						</p>
					{/if}
					{@render actions(approved ? 'Try again' : 'Continue', !!approved || proofReady, 'default')}
				</form>
			{:else if !supported}
				<p class="text-sm text-muted-foreground">This browser can't create passkeys.</p>
			{:else}
				<div>
					<Button type="button" size="sm" data-passkey="add" disabled={busy} onclick={() => open({ kind: 'add' })}>
						Add a passkey
					</Button>
				</div>
			{/if}
			{#if hasTwoFactor}
				<p class="font-mono text-xs text-muted-foreground">
					Two-factor still applies. A passkey sign-in asks for your code.
				</p>
			{/if}
		{/if}
	</div>
</PageShell.FactRow>
