// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import SecurityPage from './SecurityPage.svelte';
import type { AccountSecurityOverview } from './contracts';
import { controlCodeFieldTimers } from '$lib/test-support/codeFieldTimers';

controlCodeFieldTimers();
vi.mock('$app/forms', () => ({ enhance: () => {} }));
vi.mock('$app/navigation', () => ({ goto: vi.fn().mockResolvedValue(undefined), invalidateAll: vi.fn() }));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const SETUP_HREF = '/auth/mfa-setup?next=%2Forg%2Falpha%2Faccount%2Fsecurity';

function renderPage(hasMFA: boolean | null) {
	const security: AccountSecurityOverview = { hasMFA, currentEmail: 'synthetic@example.test', pendingEmail: null };
	return render(SecurityPage, {
		props: { security, passwordCompletion: null, form: null, mfaSetupHref: SETUP_HREF }
	});
}

async function openTurnOff() {
	await fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
	return {
		code: screen.getByLabelText('Authenticator code'),
		confirm: screen.getByRole('button', { name: /Turn off two-factor/ }),
		keep: screen.getByRole('button', { name: 'Keep it on' })
	};
}

it('follows an admission redirect instead of accepting the disable response', async () => {
	const response = new Response('<html>Account suspended</html>');
	Object.defineProperties(response, { redirected: { value: true }, url: { value: 'http://localhost/suspended' } });
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
	renderPage(true);
	const { code, confirm } = await openTurnOff();
	await fireEvent.input(code, { target: { value: '123456' } });
	await fireEvent.click(confirm);
	await waitFor(() => expect(goto).toHaveBeenCalledWith('http://localhost/suspended'));
	expect(screen.queryByText('Two-factor is off.')).toBeNull();
});
