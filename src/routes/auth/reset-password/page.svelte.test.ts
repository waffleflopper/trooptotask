// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { page } from '$app/state';
import { goto } from '$app/navigation';
import Page from './+page.svelte';
import { controlCodeFieldTimers } from '$lib/test-support/codeFieldTimers';

controlCodeFieldTimers();

vi.mock('$app/navigation', () => ({ goto: vi.fn().mockResolvedValue(undefined) }));
vi.mock('$app/state', () => ({ page: { data: { hasSession: true }, state: {} } }));
afterEach(() => {
	Object.assign(page, { data: { hasSession: true }, state: {} });
	window.history.replaceState({}, '', '/auth/reset-password');
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

it.each(['status', 'verification'])(
	'returns to login when the recovery session expires during MFA %s',
	async (stage) => {
		const response = new Response('<html>Sign in</html>');
		Object.defineProperties(response, { redirected: { value: true }, url: { value: 'http://localhost/auth/login' } });
		const fetchMock = vi.fn().mockResolvedValue(response);
		if (stage === 'verification')
			fetchMock.mockResolvedValueOnce(Response.json({ currentLevel: 'aal1', nextLevel: 'aal2' }));
		vi.stubGlobal('fetch', fetchMock);
		render(Page);
		if (stage === 'verification') {
			await fireEvent.input(await screen.findByLabelText('Authenticator Code'), { target: { value: '123456' } });
		}
		await waitFor(() => expect(goto).toHaveBeenCalledWith('http://localhost/auth/login'));
		expect(screen.queryByLabelText(/^New Password/)).toBeNull();
	}
);

it.each([['MFA required', 'aal1', 'aal2', true]])(
	'uses confirmed status for %s',
	async (_, currentLevel, nextLevel, needsMfa) => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ currentLevel, nextLevel })));
		render(Page);
		if (needsMfa) {
			expect(await screen.findByLabelText('Authenticator Code')).toBeEnabled();
			expect(screen.queryByLabelText(/^New Password/)).toBeNull();
		} else {
			expect(await screen.findByLabelText(/^New Password/)).toBeEnabled();
			expect(screen.queryByLabelText('Authenticator Code')).toBeNull();
		}
	}
);
it.each(['network error'])(
	'keeps password entry blocked after status %s and retries without replacing the recovery session',
	async (failure) => {
		let finish!: (response: Response) => void;
		const fetchMock = vi.fn();
		if (failure === 'network error') fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		else if (failure === 'provider error')
			fetchMock.mockResolvedValueOnce(
				Response.json({ currentLevel: 'aal2', nextLevel: 'aal2', error: 'unavailable' }, { status: 503 })
			);
		else if (failure === 'non-JSON') fetchMock.mockResolvedValueOnce(new Response('<html>Unavailable</html>'));
		else
			fetchMock.mockResolvedValueOnce(
				Response.json(
					failure === 'null body'
						? null
						: failure === 'missing levels'
							? {}
							: {
									currentLevel: failure === 'unknown current level' ? 'aal3' : 'aal1',
									nextLevel: failure === 'unknown next level' ? 'aal3' : 'aal2'
								}
				)
			);
		fetchMock.mockImplementationOnce(
			() =>
				new Promise<Response>((resolve) => {
					finish = resolve;
				})
		);
		vi.stubGlobal('fetch', fetchMock);
		render(Page);
		expect(await screen.findByRole('alert')).toBeTruthy();
		expect(screen.queryByLabelText(/^New Password/)).toBeNull();
		expect(screen.queryByLabelText('Authenticator Code')).toBeNull();
		const retry = screen.getByRole('button', { name: 'Retry security check' });
		retry.focus();
		expect(retry).toHaveFocus();
		await fireEvent.click(retry);
		expect(retry).toBeDisabled();
		await fireEvent.click(retry);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(fetchMock.mock.calls.every(([url]) => url === '/api/auth/mfa/status')).toBe(true);
		expect(screen.queryByLabelText(/^New Password/)).toBeNull();
		finish(Response.json({ currentLevel: 'aal1', nextLevel: 'aal2' }));
		expect(await screen.findByLabelText('Authenticator Code')).toBeEnabled();
		expect(screen.queryByLabelText(/^New Password/)).toBeNull();
		expect(screen.queryByRole('alert')).toBeNull();
	}
);

it('keeps a missing recovery session unavailable without offering a status retry', async () => {
	Object.assign(page, { data: { hasSession: false }, state: {} });
	const fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	render(Page);
	expect(await screen.findByRole('alert')).toBeTruthy();
	expect(screen.queryByRole('button', { name: 'Retry security check' })).toBeNull();
	expect(screen.queryByLabelText(/^New Password/)).toBeNull();
	expect(fetchMock).not.toHaveBeenCalled();
});
