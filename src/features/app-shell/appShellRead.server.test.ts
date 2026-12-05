import { describe, expect, it, vi } from 'vitest';
import { loadAppShellDeferredChrome } from './appShellRead.server';

describe('loadAppShellDeferredChrome', () => {
	it('hides backend error details from notification-count failures', async () => {
		const cause = new Error('relation "notifications" does not exist');
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

		try {
			const result = await loadAppShellDeferredChrome('notification-count', {
				getUnreadNotificationCount: () => Promise.reject(cause),
				getOrganizationSwitcherOrgs: () => Promise.resolve([])
			});

			expect(result).toEqual({
				part: 'notification-count',
				ok: false,
				reason: 'Unable to load app shell chrome'
			});
			if (!result.ok) {
				expect(result.reason).not.toContain('notifications');
				expect(result.reason).not.toContain('relation');
				expect(result.reason).not.toContain(cause.message);
			}
			expect(consoleError).toHaveBeenCalledWith(
				"[app-shell] Failed to load deferred chrome part 'notification-count':",
				expect.stringMatching(/^name=Error message=relation "notifications" does not exist/)
			);
		} finally {
			consoleError.mockRestore();
		}
	});
});
