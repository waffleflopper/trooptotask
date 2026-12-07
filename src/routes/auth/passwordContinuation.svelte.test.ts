// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import SecurityPage from '$features/identity/SecurityPage.svelte';
import Recovery from './reset-password/+page.svelte';
import Invite from './accept-invite/+page.svelte';
import Setup from './setup-account/+page.svelte';
import type { PasswordCompletionState } from '$features/identity/contracts';
import { controlCodeFieldTimers } from '$lib/test-support/codeFieldTimers';

controlCodeFieldTimers();
vi.mock('$app/forms', () => ({ enhance: () => {} }));
vi.mock('$app/navigation', () => ({ goto: vi.fn().mockResolvedValue(undefined) }));
vi.mock('$app/state', () => ({ page: { data: { hasSession: true }, state: {} } }));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

function mountSecurity(passwordCompletion: PasswordCompletionState = null) {
	return render(SecurityPage, {
		props: {
			security: { hasMFA: false, currentEmail: 'synthetic@example.test', pendingEmail: null },
			passwordCompletion,
			form: null,
			mfaSetupHref: '/auth/mfa-setup'
		}
	});
}
function renderSecurity(passwordCompletion: PasswordCompletionState = null) {
	const mounted = mountSecurity(passwordCompletion);
	const open = screen.queryByRole('button', { name: 'Change password' });
	if (open) void fireEvent.click(open);
	return mounted;
}
it.each(['security', 'recovery', 'invite'] as const)(
	'%s retains passwords across mutation-time MFA denial, code failure and retry',
	async (flow) => {
		const updates: unknown[] = [];
		let verified = false;
		let codeAttempts = 0;
		let finalized = false;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url, init) => {
				if (url === '/api/auth/mfa/status') return Response.json({ currentLevel: 'aal1', nextLevel: 'aal1' });
				if (url === '/api/auth/mfa/verify') {
					codeAttempts++;
					if (codeAttempts === 1) return Response.json({ error: 'Code expired' }, { status: 401 });
					verified = true;
					return Response.json({ ok: true });
				}
				if (url === '/api/auth/update-password') {
					const body = JSON.parse(init.body);
					updates.push(body);
					if (!verified) return Response.json({ code: 'mfa_required', error: 'Verify MFA' }, { status: 403 });
					return Response.json({ error: 'Synthetic mutation unavailable' }, { status: 503 });
				}
				if (url === '/api/auth/finalize-invite') {
					finalized = true;
					return Response.json({ ok: true, activated: true, accepted: 0, unavailable: 0 });
				}
				throw new Error(`Unexpected request ${url}`);
			})
		);
		if (flow === 'security') renderSecurity();
		else if (flow === 'recovery') render(Recovery);
		else render(Invite);
		const password = await screen.findByLabelText(flow === 'invite' ? /^Password/ : /^New [Pp]assword/);
		const confirm = screen.getByLabelText(/^Confirm/);
		await fireEvent.input(password, { target: { value: 'NewPassword12' } });
		await fireEvent.input(confirm, { target: { value: 'NewPassword12' } });
		if (flow === 'security')
			await fireEvent.input(document.getElementById('current-password')!, { target: { value: 'OldPassword12' } });
		await fireEvent.submit(password.closest('form')!);
		const code = await screen.findByLabelText('Authenticator Code');
		await waitFor(() => expect(code).toHaveFocus());
		expect(finalized).toBe(false);
		expect(updates).toHaveLength(1);
		await fireEvent.input(code, { target: { value: '123456' } });
		expect(await screen.findByText('Code expired')).toBeVisible();
		expect(code).toHaveValue('123456');
		await waitFor(() => expect(code).toHaveFocus());
		expect(updates).toHaveLength(1);
		await fireEvent.submit(code.closest('form')!);
		const retained = await screen.findByLabelText(flow === 'invite' ? /^Password/ : /^New [Pp]assword/);
		expect(retained).toHaveValue('NewPassword12');
		expect(screen.getByLabelText(/^Confirm/)).toHaveValue('NewPassword12');
		if (flow === 'security') expect(document.getElementById('current-password')).toHaveValue('OldPassword12');
		await waitFor(() =>
			expect(flow === 'security' ? document.getElementById('current-password') : retained).toHaveFocus()
		);
		await fireEvent.submit(retained.closest('form')!);
		expect(await screen.findByRole('button', { name: 'Check password update' })).toHaveFocus();
		expect(updates).toEqual(
			flow === 'security'
				? [
						{ currentPassword: 'OldPassword12', password: 'NewPassword12', confirmPassword: 'NewPassword12' },
						{ currentPassword: 'OldPassword12', password: 'NewPassword12', confirmPassword: 'NewPassword12' }
					]
				: [{ password: 'NewPassword12' }, { password: 'NewPassword12' }]
		);
		expect(finalized).toBe(false);
	}
);

it.each(['security', 'recovery', 'invite', 'setup'] as const)(
	'%s states the password limit in bytes, the unit that rejects 38 accented characters',
	async (flow) => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ currentLevel: 'aal1', nextLevel: 'aal1' }))
		);
		if (flow === 'security') mountSecurity();
		else if (flow === 'recovery') render(Recovery);
		else if (flow === 'invite') render(Invite);
		else
			render(Setup, {
				props: { data: { state: 'valid', viewer: null, email: 'synthetic@example.test', invitedTo: null }, form: null }
			});

		expect(await screen.findByText(/The limit is 72 bytes/)).toBeVisible();
		expect(screen.queryByText(/(12–|12 to )72 characters/)).toBeNull();
	}
);
