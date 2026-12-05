// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import SuspendModal from './SuspendModal.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function props() {
	return {
		type: 'user' as const,
		targetId: 'user-alpha',
		targetName: 'alpha@example.test',
		isSuspended: false,
		onClose: vi.fn(),
		onComplete: vi.fn(async () => {}),
		onReload: vi.fn(async () => false)
	};
}

function stubLocation() {
	const location = {
		origin: 'https://app.example.test',
		pathname: '/admin/people/user-alpha',
		search: '?tab=1',
		href: ''
	};
	vi.stubGlobal('location', location);
	return location;
}

it.each([
	['/auth/mfa-verify', 'https://app.example.test/auth/mfa-verify?next=%2Fadmin%2Fpeople%2Fuser-alpha%3Ftab%3D1'],
	['/auth/mfa-setup', 'https://app.example.test/auth/mfa-setup?next=%2Fadmin%2Fpeople%2Fuser-alpha%3Ftab%3D1']
])('sends the operator to %s and back when the server asks for step-up', async (stepUpPath, destination) => {
	const location = stubLocation();
	const fetch = vi
		.fn()
		.mockResolvedValue(Response.json({ message: 'Verify again', requiresStepUp: true, stepUpPath }, { status: 403 }));
	vi.stubGlobal('fetch', fetch);
	const callbacks = props();
	render(SuspendModal, callbacks);
	await fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
	await waitFor(() => expect(location.href).toBe(destination));
	expect(screen.getByText(/Nothing has been changed yet/)).toBeTruthy();
	expect(screen.getByRole('button', { name: /Verifying/ }).getAttribute('aria-busy')).toBe('true');
	expect(screen.queryByText('Verify again')).toBeNull();
	expect(callbacks.onComplete).not.toHaveBeenCalled();
	await fireEvent.click(screen.getByRole('button', { name: /Verifying/ }));
	expect(fetch).toHaveBeenCalledOnce();
});

it('requires a reason to suspend an Organization and sends it with the request', async () => {
	const fetch = vi.fn().mockResolvedValue(Response.json({ success: true }));
	vi.stubGlobal('fetch', fetch);
	render(SuspendModal, { ...props(), type: 'org', targetId: 'org-alpha', targetName: 'Alpha Company' });
	const suspend = screen.getByRole('button', { name: 'Suspend' });
	expect(suspend).toBeDisabled();
	await fireEvent.input(screen.getByLabelText('Reason'), { target: { value: '   ' } });
	expect(suspend).toBeDisabled();
	await fireEvent.input(screen.getByLabelText('Reason'), { target: { value: ' Abuse report 42 ' } });
	expect(suspend).toBeEnabled();
	await fireEvent.click(suspend);
	await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
	expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
		type: 'org',
		targetId: 'org-alpha',
		action: 'suspend',
		reason: 'Abuse report 42'
	});
});
