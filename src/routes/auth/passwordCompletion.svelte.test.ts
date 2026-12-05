// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { page } from '$app/state';
import SecurityPage from '$features/identity/SecurityPage.svelte';
import Recovery from './reset-password/+page.svelte';
import Invite from './accept-invite/+page.svelte';
import type { PasswordCompletionState } from '$features/identity/contracts';
import { controlCodeFieldTimers } from '$lib/test-support/codeFieldTimers';

controlCodeFieldTimers();
vi.mock('$app/forms', () => ({ enhance: () => {} }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/state', () => ({ page: { data: { hasSession: true }, state: {} } }));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

function renderSecurity(passwordCompletion: PasswordCompletionState = null) {
	const mounted = render(SecurityPage, {
		props: {
			security: { hasMFA: true, currentEmail: 'synthetic@example.test', pendingEmail: null },
			passwordCompletion,
			form: null,
			mfaSetupHref: '/auth/mfa-setup'
		}
	});
	const open = screen.queryByRole('button', { name: 'Change password' });
	if (open) void fireEvent.click(open);
	return mounted;
}
describe.each(['security', 'recovery', 'invite'] as const)('%s confirmed completion', (flow) => {
	function mount(state: 'started' | 'pending' | 'complete' | 'failed' | 'expired' | null = null) {
		const data = { hasSession: true, passwordCompletion: state };
		Object.assign(page, { data, state: {} });
		if (flow === 'security') return renderSecurity(state);
		return flow === 'recovery' ? render(Recovery) : render(Invite);
	}
	it('resumes after reload, handles MFA and a transport failure, and never resubmits the password', async () => {
		const requests: unknown[] = [];
		let mutations = 0,
			completions = 0,
			verifications = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url, init) => {
				if (url === '/api/auth/mfa/status') return Response.json({ currentLevel: 'aal2', nextLevel: 'aal2' });
				if (url === '/api/auth/mfa/verify') {
					verifications++;
					return verifications === 1
						? Response.json({ error: 'Code rejected' }, { status: 401 })
						: Response.json({ ok: true });
				}
				if (url !== '/api/auth/update-password') throw Error(`Unexpected ${url}`);
				const body = JSON.parse(init.body);
				requests.push(body);
				if (body.password) {
					mutations++;
					return Response.json(
						{ ok: false, passwordUpdated: true, code: 'session_revocation_pending' },
						{ status: 202 }
					);
				}
				expect(body).toEqual({ action: 'complete' });
				completions++;
				if (completions === 1) return Response.json({ code: 'mfa_required' }, { status: 403 });
				if (completions === 2) throw Error('private transport');
				return Response.json({ ok: true });
			})
		);
		const mounted = mount();
		const password = await screen.findByLabelText(flow === 'invite' ? /^Password/ : /^New [Pp]assword/);
		await fireEvent.input(password, { target: { value: 'NewPassword12' } });
		await fireEvent.input(screen.getByLabelText(/^Confirm/), { target: { value: 'NewPassword12' } });
		if (flow === 'security')
			await fireEvent.input(document.getElementById('current-password')!, { target: { value: 'OldPassword12' } });
		await fireEvent.submit(password.closest('form')!);
		expect(await screen.findByRole('button', { name: 'Finish password update' })).toBeEnabled();
		expect(screen.queryByLabelText(/^Confirm/)).toBeNull();
		mounted.unmount();
		mount('pending');
		const resume = await screen.findByRole('button', { name: 'Finish password update' });
		await waitFor(() => expect(resume).toHaveFocus());
		await fireEvent.submit(resume.closest('form')!);
		const code = await screen.findByLabelText('Authenticator Code');
		await fireEvent.input(code, { target: { value: '123456' } });
		expect(await screen.findByText('Code rejected')).toBeVisible();
		await fireEvent.submit(code.closest('form')!);
		const retry = await screen.findByRole('button', { name: 'Finish password update' });
		await waitFor(() => expect(retry).toHaveFocus());
		await fireEvent.submit(retry.closest('form')!);
		expect(await screen.findByRole('alert')).toBeVisible();
		expect(document.body.textContent).not.toContain('private transport');
		await waitFor(() => expect(retry).toHaveFocus());
		await fireEvent.submit(retry.closest('form')!);
		if (flow === 'security') expect(await screen.findByRole('button', { name: 'Change password again' })).toBeEnabled();
		if (flow === 'recovery') expect(await screen.findByRole('heading', { name: 'Password updated' })).toBeVisible();
		if (flow === 'invite') expect(await screen.findByRole('button', { name: 'Finish activation' })).toHaveFocus();
		expect(mutations).toBe(1);
		expect(requests.slice(1)).toEqual([{ action: 'complete' }, { action: 'complete' }, { action: 'complete' }]);
	});
	it('does not reopen password entry for an expired attempt', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		mount('expired');
		for (const signOut of await screen.findAllByRole('button', { name: 'Sign out' })) expect(signOut).toBeEnabled();
		expect(screen.queryByLabelText(/^Confirm/)).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
