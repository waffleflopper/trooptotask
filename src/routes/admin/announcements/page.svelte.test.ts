// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { ActionResult, SubmitFunction } from '$app/forms';
import { frameworkOutcome } from '$lib/test-support/sveltekitEnhance';
import type { PlatformAnnouncement } from '$features/platform-admin/contracts';
import Banners from './+page.svelte';
import type { PageData } from './$types';

const { forms, invalidateAll, navigation, gotoMock } = vi.hoisted(() => ({
	gotoMock: vi.fn(),
	forms: new Map<string, SubmitFunction>(),
	invalidateAll: vi.fn(),
	navigation: [] as Array<() => void>
}));
vi.mock('$app/navigation', () => ({
	goto: gotoMock,
	invalidateAll,
	beforeNavigate: (callback: () => void) => navigation.push(callback)
}));
vi.mock('$app/forms', () => ({
	enhance: (form: HTMLFormElement, submit: SubmitFunction) => {
		forms.set(formKey(form), submit);
		return { destroy: () => forms.delete(formKey(form)) };
	}
}));

const notice: PlatformAnnouncement = {
	id: '11111111-1111-4111-8111-111111111111',
	title: 'Active notice',
	message: 'Keep this notice',
	type: 'info',
	isActive: true,
	createdAt: '2026-10-01T12:00:00Z',
	expiresAt: null
};
const peer: PlatformAnnouncement = {
	...notice,
	id: '22222222-2222-4222-8222-222222222222',
	title: 'Peer notice',
	isActive: false
};
function bannerData(actorId = 'admin-a', announcements: PlatformAnnouncement[] = [notice, peer]): PageData {
	return {
		viewer: null,
		adminUserId: actorId,
		adminEmail: 'admin@example.test',
		inboxOpenCount: Promise.resolve(0),
		banners: Promise.resolve({ status: 'loaded' as const, announcements }),
		dismissals: Promise.resolve({ status: 'loaded' as const, counts: { [notice.id]: 2 } })
	};
}
async function renderBanners(data = bannerData()) {
	const view = render(Banners, { props: { data, form: null } });
	await screen.findByRole('button', { name: 'Turn off Active notice' });
	return view;
}
async function land(view: Awaited<ReturnType<typeof renderBanners>>, data = bannerData()) {
	await act(async () => {
		await view.rerender({ data, form: null });
	});
}

const succeeded: ActionResult = { type: 'success', status: 200, location: '/', data: { success: true } };
const uncertainResults: ActionResult[] = [
	{ type: 'error', status: 500, error: { status: 500, message: 'Private transport detail' } },
	{ type: 'failure', status: 500, location: '/', data: { error: 'Private provider detail' } }
];

beforeEach(() => {
	invalidateAll.mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	forms.clear();
	navigation.length = 0;
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});

function formKey(form: HTMLFormElement) {
	const fields = new FormData(form);
	return `${form.getAttribute('action')}:${fields.get('id') ?? fields.get('feedbackId') ?? ''}`;
}

async function submit(button: HTMLElement) {
	await act();
	const form = button.closest('form')!;
	const input = {
		formElement: form,
		formData: new FormData(form),
		action: new URL(form.action),
		controller: new AbortController(),
		submitter: button,
		cancel: vi.fn()
	};
	let callback: Awaited<ReturnType<SubmitFunction>>;
	await act(async () => {
		const handler = forms.get(formKey(form));
		if (!handler)
			throw new Error(
				`Form enhancement unavailable: ${forms.size} registrations, selected ${form?.getAttribute('action')}`
			);
		callback = await handler(input);
	});
	return {
		cancel: input.cancel,
		finish: async (result: ActionResult) => {
			if (!callback) throw new Error('Submission was canceled');
			await act(async () => {
				await callback!({
					...input,
					...frameworkOutcome(result, { form, applyForm: async () => {}, invalidate: () => invalidateAll() })
				});
			});
		}
	};
}
async function openBanner() {
	await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Unsent title' } });
	await fireEvent.input(screen.getByLabelText('Message'), { target: { value: 'Unsent message' } });
}

describe('banner form ownership', () => {
	it.each(uncertainResults)(
		'requires readback after an unconfirmed $type before permitting another mutation',
		async (result) => {
			const view = await renderBanners();
			await openBanner();
			await (await submit(screen.getByRole('button', { name: 'Publish to all users' }))).finish(result);
			expect(screen.getByLabelText('Title')).toHaveProperty('value', 'Unsent title');
			expect(screen.getByRole('button', { name: 'Publish to all users' })).toHaveProperty('disabled', true);
			expect(screen.queryByText(/Private (transport|provider) detail/)).toBeNull();
			expect(
				(await submit(screen.getByRole('button', { name: 'Turn off Active notice' }))).cancel
			).toHaveBeenCalledOnce();
			expect(invalidateAll).not.toHaveBeenCalled();
			await fireEvent.click(screen.getByRole('button', { name: 'Reload banners' }));
			expect(screen.getByRole('button', { name: 'Publish to all users' })).toHaveProperty('disabled', true);
			await land(view);
			await waitFor(() =>
				expect(screen.getByRole('button', { name: 'Publish to all users' })).toHaveProperty('disabled', false)
			);
			expect(invalidateAll).toHaveBeenCalledOnce();
		}
	);

	it('asks for confirmation naming the banner before a Delete can dispatch or lock the page', async () => {
		await renderBanners();
		const deleteButton = screen.getByRole('button', { name: 'Delete Active notice' });
		const request = await submit(deleteButton);
		expect(request.cancel).toHaveBeenCalledOnce();
		const dialog = screen.getByRole('alertdialog');
		expect(dialog.textContent).toContain('Delete "Active notice"? This cannot be undone.');
		expect(deleteButton).toHaveProperty('disabled', false);
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(document.activeElement).toBe(deleteButton));
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(invalidateAll).not.toHaveBeenCalled();
	});

	it('submits the Delete only after its confirmation, stays busy until the result, then focuses Title', async () => {
		const view = await renderBanners();
		const deleteButton = screen.getByRole('button', { name: 'Delete Active notice' });
		const requestSubmit = vi.spyOn(deleteButton.closest('form')!, 'requestSubmit').mockImplementation(() => {});
		await submit(deleteButton);
		await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
		expect(requestSubmit).toHaveBeenCalledWith(deleteButton);
		const confirmed = await submit(deleteButton);
		expect(confirmed.cancel).not.toHaveBeenCalled();
		invalidateAll.mockImplementationOnce(async () => {
			const remaining = [notice, peer];
			await view.rerender({ data: bannerData('admin-a', remaining.slice(1)), form: null });
		});
		expect(screen.getByRole('alertdialog').getAttribute('aria-busy')).toBe('true');
		await confirmed.finish(succeeded);
		expect(screen.queryByRole('alertdialog')).toBeNull();
		await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Title')));
	});

	it('follows the Type control into the hidden field and the preview', async () => {
		await renderBanners();
		await openBanner();
		await fireEvent.click(screen.getByRole('radio', { name: 'Maintenance' }));
		const form = screen.getByLabelText('Title').closest('form')!;
		expect(new FormData(form).get('type')).toBe('maintenance');
		expect(within(screen.getByTestId('banner-preview')).getByText('Unsent message')).toBeTruthy();
	});

	it.each([
		['Turn off Active notice', 'false'],
		['Turn on Peer notice', 'true']
	])('%s submits the desired active state %s', async (name, isActive) => {
		await renderBanners();
		const button = screen.getByRole('button', { name });
		expect(new FormData(button.closest('form')!).get('isActive')).toBe(isActive);
	});
});
