import { afterEach, describe, expect, it, vi } from 'vitest';
import { toastStore } from '$lib/stores/toast.svelte';
import { submitDeletionRequest } from './submitDeletionRequest';
vi.mock('$lib/stores/toast.svelte', () => ({ toastStore: { info: vi.fn(), error: vi.fn() } }));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('owned request submission', () => {
	it('does not dispatch an approval request from a departed editor', async () => {
		const request = vi.fn();
		vi.stubGlobal('fetch', request);

		expect(
			await submitDeletionRequest(
				'org-a',
				'rating_scheme_entry',
				'entry',
				'Saved evaluation',
				'/org/org-a/evals',
				() => false
			)
		).toBe(false);
		expect(request).not.toHaveBeenCalled();
		expect(toastStore.info).not.toHaveBeenCalled();
		expect(toastStore.error).not.toHaveBeenCalled();
	});

	it.each([200, 409])(
		'acknowledges %i and preserves source intent without submitting actor metadata',
		async (status) => {
			const request = vi.fn().mockResolvedValue(new Response(null, { status }));
			vi.stubGlobal('fetch', request);
			expect(
				await submitDeletionRequest('org-a', 'rating_scheme_entry', 'entry', 'Saved evaluation', '/org/org-a/evals')
			).toBe(true);
			expect(request).toHaveBeenCalledWith('/org/org-a/api/deletion-requests', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					resourceType: 'rating_scheme_entry',
					resourceId: 'entry',
					resourceDescription: 'Saved evaluation',
					resourceUrl: '/org/org-a/evals'
				})
			});
			expect(toastStore.info).toHaveBeenCalled();
			expect(toastStore.error).not.toHaveBeenCalled();
		}
	);
});
