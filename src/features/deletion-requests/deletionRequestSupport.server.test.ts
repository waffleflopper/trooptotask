import { describe, expect, it, vi } from 'vitest';
import { runInErrorScope } from '$features/error-reporting/index.server';
import { fireAndForgetNotification } from './deletionRequestSupport.server';

async function recordedFailures(send: () => Promise<void>) {
	const record = vi.fn(async () => {});
	await runInErrorScope(
		{ record, routeId: null, method: 'POST', userId: () => null, organizationId: async () => null },
		async () => {
			fireAndForgetNotification(send);
			await new Promise((resolve) => setTimeout(resolve));
		}
	);
	return record.mock.calls;
}

describe('fireAndForgetNotification', () => {
	it.each([
		['rejects', () => Promise.reject(new Error('delivery refused'))],
		[
			'throws before returning',
			(): Promise<void> => {
				throw new Error('delivery refused');
			}
		]
	])('records a notification send that %s', async (_name, send) => {
		const calls = await recordedFailures(send);

		expect(calls).toEqual([[expect.objectContaining({ origin: 'server', message: 'delivery refused' })]]);
	});

	it('records nothing for a delivered notification', async () => {
		expect(await recordedFailures(async () => {})).toEqual([]);
	});
});
