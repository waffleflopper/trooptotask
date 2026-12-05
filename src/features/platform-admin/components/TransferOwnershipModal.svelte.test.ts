// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { stringify } from 'devalue';
import { redirectToSensitiveActionStepUp } from '$features/identity';
import TransferOwnershipModal from './TransferOwnershipModal.svelte';

vi.mock('$features/identity', () => ({ redirectToSensitiveActionStepUp: vi.fn(() => false) }));
// The client entry normally initializes the transport that real deserialize uses.
vi.mock('../../../../node_modules/@sveltejs/kit/src/runtime/app/internal/transport.js', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	parse: (await import('devalue')).parse
}));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

function props() {
	return {
		orgId: 'org-alpha',
		orgName: 'Alpha Clinic',
		members: [
			{ userId: 'owner-alpha', email: 'owner@example.test', role: 'owner' },
			{ userId: 'member-alpha', email: 'member@example.test', role: 'member' }
		],
		onClose: vi.fn(),
		onComplete: vi.fn(async () => {}),
		onReload: vi.fn(async () => ({ ownerUserId: 'owner-alpha', targetIsEligible: true }))
	};
}
function actionResponse(
	type: 'success' | 'failure',
	data: Record<string, unknown>,
	status = type === 'failure' ? 400 : 200,
	httpStatus = status
) {
	return Response.json({ type, status, data: stringify(data) }, { status: httpStatus });
}
async function confirm() {
	await fireEvent.change(screen.getByLabelText('New owner'), { target: { value: 'member-alpha' } });
	await fireEvent.input(screen.getByLabelText('Type Alpha Clinic to confirm'), { target: { value: 'Alpha Clinic' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));
}

it.each([
	{ ownerUserId: 'third-owner', targetIsEligible: true },
	{ ownerUserId: 'owner-alpha', targetIsEligible: false }
])('refuses a stale retry after ownership or membership changes: %j', async (current) => {
	const fetch = vi.fn().mockRejectedValue(new Error('reply lost'));
	vi.stubGlobal('fetch', fetch);
	const callbacks = props();
	callbacks.onReload.mockResolvedValue(current);
	render(TransferOwnershipModal, callbacks);
	await confirm();
	await screen.findByRole('button', { name: 'Reload details' });
	await fireEvent.click(screen.getByRole('button', { name: 'Reload details' }));
	await screen.findByRole('button', { name: 'Close and review' });
	expect(screen.queryByRole('button', { name: 'Transfer ownership' })).toBeNull();
	expect((screen.getByLabelText('New owner') as HTMLSelectElement).disabled).toBe(true);
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(callbacks.onComplete).not.toHaveBeenCalled();
});

it('forwards the existing Identity step-up fields without completing a transfer', async () => {
	vi.mocked(redirectToSensitiveActionStepUp).mockReturnValueOnce(true);
	const fields = { requiresStepUp: true, stepUpPath: '/auth/mfa-verify', error: { message: 'Confirm your identity' } };
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(actionResponse('failure', fields)));
	const callbacks = props();
	render(TransferOwnershipModal, callbacks);
	await confirm();
	expect(redirectToSensitiveActionStepUp).toHaveBeenCalledWith(fields);
	expect(callbacks.onComplete).not.toHaveBeenCalled();
});
