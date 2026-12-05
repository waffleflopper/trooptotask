// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';

const { invalidateAll, beforeNavigate } = vi.hoisted(() => ({ invalidateAll: vi.fn(), beforeNavigate: vi.fn() }));
vi.mock('$app/navigation', () => ({ invalidateAll, beforeNavigate }));
// The client entry normally initializes the transport that real deserialize uses.
vi.mock('../../../../../node_modules/@sveltejs/kit/src/runtime/app/internal/transport.js', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	parse: (await import('devalue')).parse
}));
import Page from './+page.svelte';
import type { PageData } from './$types';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

type Organization = PageData['organization'];
type Activity = Awaited<PageData['activity']>;

function makeOrganization(isSuspended = false, overrides: Partial<Organization> = {}): Organization {
	return {
		id: 'org-1',
		name: 'Alpha Company',
		createdAt: '2026-04-01T00:00:00Z',
		suspendedAt: isSuspended ? '2026-05-01T00:00:00Z' : null,
		status: isSuspended ? 'suspended' : 'active',
		lastActiveAt: null,
		personnelCount: 12,
		suspension: isSuspended
			? { reason: 'Abuse report 42', suspendedAt: '2026-05-01T00:00:00Z', suspendedByEmail: 'operator@example.test' }
			: null,
		members: [
			{ userId: 'owner-1', email: 'owner@example.test', role: 'owner', lastSignInAt: null },
			{ userId: 'member-1', email: 'member@example.test', role: 'member', lastSignInAt: '2026-04-02T00:00:00Z' }
		],
		invitations: [],
		...overrides
	};
}

function makePageData(
	isSuspended = false,
	overrides: Partial<Organization> = {},
	activity: Promise<Activity> = Promise.resolve({ status: 'ready', events: [] })
): PageData {
	return { organization: makeOrganization(isSuspended, overrides), activity } as PageData;
}

function renderDetail(isSuspended = false) {
	return render(Page, { props: { data: makePageData(isSuspended) } });
}

async function chooseSuspension(action: 'Suspend' | 'Unsuspend') {
	await fireEvent.click(screen.getByRole('button', { name: `${action} organization` }));
	return screen.findByRole('dialog');
}

async function confirmSuspension(reason = 'Abuse report 42') {
	const dialog = within(screen.getByRole('dialog'));
	await fireEvent.input(dialog.getByLabelText('Reason'), { target: { value: reason } });
	await fireEvent.click(dialog.getByRole('button', { name: 'Suspend' }));
}

async function startTransfer() {
	await fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));
	const dialog = within(screen.getByRole('dialog'));
	await fireEvent.change(dialog.getByLabelText('New owner'), { target: { value: 'member-1' } });
	await fireEvent.input(dialog.getByLabelText('Type Alpha Company to confirm'), { target: { value: 'Alpha Company' } });
	await fireEvent.click(dialog.getByRole('button', { name: 'Transfer ownership' }));
}

describe('admin organization detail', () => {
	it('opens ownership transfer with eligible members and requires name confirmation', async () => {
		renderDetail();
		expect(screen.getByRole('link', { name: 'member@example.test' }).getAttribute('href')).toBe(
			'/admin/people/member-1'
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));
		const dialog = within(screen.getByRole('dialog'));
		expect(dialog.queryByRole('option', { name: /owner@example.test/ })).toBeNull();
		const confirm = dialog.getByRole('button', { name: 'Transfer ownership' });
		expect(confirm).toBeDisabled();
		await fireEvent.change(dialog.getByRole('combobox', { name: 'New owner' }), { target: { value: 'member-1' } });
		expect(confirm).toBeDisabled();
		await fireEvent.input(dialog.getByRole('textbox', { name: /Type Alpha Company/ }), {
			target: { value: 'Alpha Company' }
		});
		expect(confirm).toBeEnabled();
		await fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('refreshes acknowledged Organization suspension before offering unsuspension', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ success: true })));
		const view = renderDetail();
		invalidateAll.mockImplementation(async () => {
			await view.rerender({ data: makePageData(true) });
		});
		await chooseSuspension('Suspend');
		await confirmSuspension();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(screen.getByRole('button', { name: 'Unsuspend organization' })).toBeTruthy();
		expect(invalidateAll).toHaveBeenCalledTimes(1);
	});

	it('reads unchanged Organization suspension before permitting explicit retry', async () => {
		const fetch = vi.fn().mockRejectedValue(new Error('reply lost'));
		vi.stubGlobal('fetch', fetch);
		const view = renderDetail();
		invalidateAll.mockImplementation(async () => {
			await view.rerender({ data: makePageData() });
		});
		await chooseSuspension('Suspend');
		await confirmSuspension();
		await screen.findByRole('button', { name: 'Reload details' });
		await fireEvent.click(screen.getByRole('button', { name: 'Reload details' }));
		await screen.findByText(/Details refreshed/);
		expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Suspend' })).toBeEnabled();
		expect(invalidateAll).toHaveBeenCalledTimes(1);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it.each(['owner-1', 'member-1', 'third-owner'])(
		'reconciles a fresh owner=%s without another transfer or success claim',
		async (ownerUserId) => {
			const fetch = vi.fn().mockRejectedValue(new Error('reply lost'));
			vi.stubGlobal('fetch', fetch);
			const view = renderDetail();
			invalidateAll.mockImplementation(async () => {
				const members = makeOrganization().members.map((member) => ({
					...member,
					role: member.userId === ownerUserId ? ('owner' as const) : ('member' as const)
				}));
				if (ownerUserId === 'third-owner')
					members.push({ userId: ownerUserId, email: 'third@example.test', role: 'owner', lastSignInAt: null });
				await view.rerender({ data: makePageData(false, { members }) });
			});
			await startTransfer();
			await screen.findByRole('button', { name: 'Reload details' });
			await fireEvent.click(screen.getByRole('button', { name: 'Reload details' }));
			if (ownerUserId === 'member-1') {
				await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
			} else if (ownerUserId === 'owner-1') {
				await screen.findByText(/Details refreshed/);
				expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Transfer ownership' })).toBeEnabled();
			} else {
				await screen.findByRole('button', { name: 'Close and review' });
				expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Transfer ownership' })).toBeNull();
			}
			expect(invalidateAll).toHaveBeenCalledTimes(1);
			expect(fetch).toHaveBeenCalledTimes(1);
		}
	);
});
