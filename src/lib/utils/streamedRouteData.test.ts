import { describe, expect, it, vi } from 'vitest';
import { observeDeferred } from './streamedRouteData';

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('streamedRouteData helpers', () => {
	it('ignores stale deferred resolutions and rejections after cancellation', async () => {
		const onResolve = vi.fn();
		const onReject = vi.fn();
		const first = deferred<string>();
		let cancelled = false;

		const pending = observeDeferred(first.promise, {
			fallbackMessage: 'Failed to load workspace',
			onResolve,
			onReject,
			isCancelled: () => cancelled
		});

		cancelled = true;
		first.resolve('ready');
		await pending;

		const second = deferred<string>();
		const rejected = observeDeferred(second.promise, {
			fallbackMessage: 'Failed to load workspace',
			onResolve,
			onReject,
			isCancelled: () => cancelled
		});

		second.reject(new Error('late failure'));
		await rejected;

		expect(onResolve).not.toHaveBeenCalled();
		expect(onReject).not.toHaveBeenCalled();
	});
});
