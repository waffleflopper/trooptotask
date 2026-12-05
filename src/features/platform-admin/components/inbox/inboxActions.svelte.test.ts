import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ applyAction: vi.fn() }));
vi.mock('$features/identity', () => ({ redirectToSensitiveActionStepUp: () => false }));
const toasts = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock('$lib/stores/toast.svelte', () => ({ toastStore: toasts }));

import { createInboxActions } from './inboxActions.svelte';

async function submit(
	actions: ReturnType<typeof createInboxActions>,
	result: { type: string; data?: Record<string, unknown> }
) {
	const after = actions.enhanceFor('approve')({ cancel: () => {} } as never) as unknown as (input: {
		result: never;
	}) => Promise<void>;
	await after({ result: result as never });
}

describe('Inbox item commands', () => {
	it('keeps a send that already went out from reading as a failed send', async () => {
		const settled = vi.fn();
		const actions = createInboxActions(settled);

		await submit(actions, {
			type: 'failure',
			data: { error: 'The setup email was sent, but the audit failed. Reload before sending again.', emailSent: true }
		});

		expect(actions.notice).toContain('Reload before sending again');
		expect(actions.error).toBeNull();
		expect(settled).toHaveBeenCalledWith(false);
	});
});
