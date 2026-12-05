// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AnnouncementBanner from './AnnouncementBanner.svelte';

function heldResponse() {
	let release!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => {
		release = resolve;
	});
	return { pending, release };
}

const announcement = {
	id: 'announcement-1',
	title: 'Heads up',
	message: 'Maintenance tonight',
	type: 'maintenance' as const
};

it.each([200, 503])('ignores a pending account A dismissal after replacement with B (%i)', async (status) => {
	const held = heldResponse();
	vi.stubGlobal('fetch', vi.fn().mockReturnValue(held.pending));
	const view = render(AnnouncementBanner, { accountId: 'account-a', announcements: [announcement] });
	await fireEvent.click(screen.getByRole('button', { name: 'Dismiss announcement: Heads up' }));
	expect(screen.getByRole('button', { name: 'Dismiss announcement: Heads up' }).getAttribute('aria-disabled')).toBe(
		'true'
	);
	await view.rerender({ accountId: 'account-b', announcements: [announcement] });
	held.release(new Response(null, { status }));
	await held.pending;
	await waitFor(() =>
		expect(
			screen.getByRole('button', { name: 'Dismiss announcement: Heads up' }).getAttribute('aria-disabled')
		).toBeNull()
	);
	expect(screen.getByText('Heads up')).toBeTruthy();
	expect(screen.getAllByRole('alert')).toHaveLength(1);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('AnnouncementBanner', () => {
	it('renders announcements with shared alert styling and dismisses through the API', async () => {
		const onCountChange = vi.fn();
		const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		render(AnnouncementBanner, {
			accountId: 'account-a',
			announcements: [{ id: 'announcement-1', title: 'Heads up', message: 'Maintenance tonight', type: 'maintenance' }],
			onCountChange
		});

		const alert = screen.getByRole('alert');
		expect(alert.getAttribute('data-slot')).toBe('alert');
		expect(screen.getByText('Heads up')).toBeTruthy();
		expect(screen.getByText('Maintenance tonight')).toBeTruthy();

		await fireEvent.click(screen.getByRole('button', { name: 'Dismiss announcement: Heads up' }));

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith('/api/announcements/dismiss', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ announcementId: 'announcement-1' })
			});
			expect(screen.queryByRole('alert')).toBeNull();
		});
		expect(onCountChange).toHaveBeenCalledWith(0);
	});
});
