import { describe, expect, it, vi } from 'vitest';
import { fireAndForgetNotification } from './deletionRequestSupport.server';

describe('fireAndForgetNotification', () => {
	it.each([
		['rejects', () => Promise.reject(new Error('delivery refused'))],
		[
			'throws before returning',
			(): Promise<void> => {
				throw new Error('delivery refused');
			}
		]
	])('lets the mutation succeed when a notification send %s', async (_name, send) => {
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);
		try {
			expect(() => fireAndForgetNotification(send)).not.toThrow();
			await new Promise((resolve) => setTimeout(resolve));
			expect(unhandled).not.toHaveBeenCalled();
		} finally {
			process.off('unhandledRejection', unhandled);
		}
	});
});
