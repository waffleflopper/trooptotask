// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { controlCodeFieldTimers } from '$lib/test-support/codeFieldTimers';
import Page from './+page.svelte';

controlCodeFieldTimers();

vi.mock('$app/navigation', () => ({ goto: vi.fn().mockResolvedValue(undefined) }));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const next = '/org/alpha/settings';
const ready = () =>
	Response.json({ factorId: 'factor-1', qrCode: 'data:image/png;base64,AAAA', secret: 'ABCDEFGHJKLM' });
const renderPage = () => render(Page, { props: { data: { next } } as never });
const codeField = () => screen.getByLabelText('6-digit code from the app');

it('turns MFA on from the sixth digit and returns to the continuation with fresh data', async () => {
	const fetchMock = vi
		.fn()
		.mockResolvedValueOnce(ready())
		.mockResolvedValueOnce(Response.json({ ok: true }));
	vi.stubGlobal('fetch', fetchMock);
	renderPage();
	await waitFor(() => expect(codeField()).toBeEnabled());
	await fireEvent.input(codeField(), { target: { value: '123456' } });
	await waitFor(() => expect(goto).toHaveBeenCalledWith(next, { refreshAll: true }));
	expect(fetchMock).toHaveBeenLastCalledWith(
		'/api/auth/mfa/enroll/verify',
		expect.objectContaining({ body: JSON.stringify({ factorId: 'factor-1', code: '123456' }) })
	);
});

it('follows an admission redirect instead of reading the setup response', async () => {
	const response = new Response('<html>Account suspended</html>');
	Object.defineProperties(response, { redirected: { value: true }, url: { value: 'http://localhost/suspended' } });
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
	renderPage();
	await waitFor(() => expect(goto).toHaveBeenCalledWith('http://localhost/suspended'));
	expect(screen.queryByRole('img', { name: 'QR code for your authenticator app' })).toBeNull();
});

it('discards the pending factor when setup is cancelled', async () => {
	const fetchMock = vi
		.fn()
		.mockResolvedValueOnce(ready())
		.mockResolvedValueOnce(Response.json({ ok: true }));
	vi.stubGlobal('fetch', fetchMock);
	renderPage();
	await screen.findByRole('img', { name: 'QR code for your authenticator app' });
	await fireEvent.click(screen.getByRole('button', { name: 'Cancel setup' }));
	await waitFor(() => expect(goto).toHaveBeenCalledWith(next, { refreshAll: true }));
	expect(fetchMock).toHaveBeenLastCalledWith(
		'/api/auth/mfa/enroll/cancel',
		expect.objectContaining({ body: JSON.stringify({ factorId: 'factor-1' }) })
	);
});
