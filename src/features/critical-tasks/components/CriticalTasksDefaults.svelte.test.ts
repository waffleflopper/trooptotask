// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invalidate } from '$app/navigation';
import CriticalTasksDefaults from './CriticalTasksDefaults.svelte';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn().mockResolvedValue(undefined) }));
const pageState = vi.hoisted(() => ({ params: { orgId: 'org-a' } }));
vi.mock('$app/state', () => ({ page: pageState }));

afterEach(() => {
	cleanup();
	pageState.params.orgId = 'org-a';
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});

const settings = { defaultExpirationMonths: 12, expiringSoonWarningDays: 60 };

describe('Critical Tasks defaults', () => {
	it('saves the defaults, closes the dialog without waiting for the refresh and refreshes Critical Tasks data', async () => {
		const fetch = vi.fn().mockResolvedValue(Response.json({}));
		vi.stubGlobal('fetch', fetch);
		vi.mocked(invalidate).mockReturnValueOnce(new Promise(() => {}));
		render(CriticalTasksDefaults, { orgId: 'org-a', settings, open: true });
		await fireEvent.input(screen.getByLabelText('Default expiration'), { target: { value: '24' } });
		await fireEvent.input(screen.getByLabelText('Expiring-soon window'), { target: { value: '90' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(fetch).toHaveBeenCalledTimes(1);
		const [url, init] = fetch.mock.calls[0];
		expect(url).toBe('/org/org-a/api/critical-tasks/settings');
		expect(JSON.parse(init.body)).toEqual({ defaultExpirationMonths: 24, expiringSoonWarningDays: 90 });
		expect(invalidate).toHaveBeenCalledWith('app:critical-tasks-data');
	});

	it('leaves another Organization unrefreshed when the save succeeds after the user switched to it', async () => {
		let reply!: (response: Response) => void;
		vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((resolve) => (reply = resolve))));
		const view = render(CriticalTasksDefaults, { orgId: 'org-a', settings, open: true });
		await fireEvent.input(screen.getByLabelText('Default expiration'), { target: { value: '24' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		view.unmount();
		pageState.params.orgId = 'org-b';

		reply(Response.json({}));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(invalidate).not.toHaveBeenCalled();
	});
});
