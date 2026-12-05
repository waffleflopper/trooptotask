// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import SecurityPage from '$features/identity/SecurityPage.svelte';
import Recovery from './reset-password/+page.svelte';
import Invite from './accept-invite/+page.svelte';
import type { PasswordCompletionState } from '$features/identity/contracts';
vi.mock('$app/forms', () => ({ enhance: () => {} }));
vi.mock('$app/navigation', () => ({ goto: vi.fn().mockResolvedValue(undefined) }));
vi.mock('$app/state', () => ({ page: { data: { hasSession: true }, state: {} } }));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	vi.useRealTimers();
});

function renderSecurity(passwordCompletion: PasswordCompletionState = null) {
	const mounted = render(SecurityPage, {
		props: {
			security: { hasMFA: false, currentEmail: 'synthetic@example.test', pendingEmail: null },
			passwordCompletion,
			form: null,
			mfaSetupHref: '/auth/mfa-setup'
		}
	});
	const open = screen.queryByRole('button', { name: 'Change password' });
	if (open) void fireEvent.click(open);
	return mounted;
}
describe.each(['security', 'recovery', 'invite'] as const)('%s mutation acknowledgment', (flow) => {
	async function form() {
		if (flow === 'security') renderSecurity();
		else if (flow === 'recovery') render(Recovery);
		else render(Invite);
		const password = await screen.findByLabelText(flow === 'invite' ? /^Password/ : /^New [Pp]assword/);
		const confirm = screen.getByLabelText(/^Confirm/);
		await fireEvent.input(password, { target: { value: 'NewPassword12' } });
		await fireEvent.input(confirm, { target: { value: 'NewPassword12' } });
		const first = flow === 'security' ? document.getElementById('current-password')! : password;
		if (flow === 'security') await fireEvent.input(first, { target: { value: 'OldPassword12' } });
		return { password, confirm, first, element: password.closest('form')! };
	}
	it('follows expiry redirects without clearing drafts or treating redirected HTML as success', async () => {
		const response = new Response('<html>Login</html>');
		Object.defineProperties(response, {
			redirected: { value: true },
			url: { value: 'https://app.invalid/auth/login' }
		});
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url) =>
				url === '/api/auth/mfa/status' ? Response.json({ currentLevel: 'aal1', nextLevel: 'aal1' }) : response
			)
		);
		const h = await form();
		await fireEvent.submit(h.element);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('https://app.invalid/auth/login'));
		expect(h.password).toHaveValue('NewPassword12');
	});
});
