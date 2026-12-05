// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { ActionResult, SubmitFunction } from '$app/forms';
import { frameworkOutcome } from '$lib/test-support/sveltekitEnhance';
import type { WhatsNewListEntry } from '$features/platform-admin/contracts';
import type { PageData } from './$types';

const { forms, invalidateAll, gotoMock, navigation } = vi.hoisted(() => ({
	gotoMock: vi.fn(),
	forms: new Map<string, SubmitFunction>(),
	invalidateAll: vi.fn(),
	navigation: [] as Array<(event: { to: { url: URL } | null; from: { url: URL } | null }) => void>
}));
vi.mock('$app/navigation', () => ({
	goto: gotoMock,
	invalidateAll,
	beforeNavigate: (callback: (typeof navigation)[number]) => navigation.push(callback)
}));
vi.mock('$app/state', async () => {
	const { SvelteURL } = await import('svelte/reactivity');
	return { page: { url: new SvelteURL('http://localhost/admin/announcements/whats-new') } };
});
vi.mock('$app/forms', () => ({
	enhance: (form: HTMLFormElement, submit: SubmitFunction) => {
		forms.set(form.getAttribute('action') ?? '', submit);
		return { destroy: () => forms.delete(form.getAttribute('action') ?? '') };
	}
}));

import { page } from '$app/state';
import WhatsNew from './+page.svelte';

const pageState = page as unknown as { url: URL };

const draft: WhatsNewListEntry = {
	id: 'draft-1',
	title: 'Draft entry',
	paragraphs: ['Draft body'],
	publishedOn: null,
	updatedBy: 'operator-1',
	updatedAt: '2026-10-24T00:00:00Z',
	shownToUsers: false
};
const live: WhatsNewListEntry = {
	...draft,
	id: 'live-1',
	title: 'Live entry',
	paragraphs: ['First', 'Second'],
	publishedOn: '2026-10-20',
	shownToUsers: true
};
const old: WhatsNewListEntry = {
	...live,
	id: 'old-1',
	title: 'Old entry',
	publishedOn: '2026-01-01',
	shownToUsers: false
};

type Entries = PageData['entries'];
function data(entries: WhatsNewListEntry[] | Entries = [draft, live, old], actor = 'admin-a'): PageData {
	return {
		viewer: null,
		adminUserId: actor,
		adminEmail: 'admin@example.test',
		inboxOpenCount: Promise.resolve(0),
		entries: Array.isArray(entries) ? Promise.resolve({ status: 'loaded' as const, entries }) : entries
	};
}
function open(search = '') {
	pageState.url.search = search;
}
async function renderPage(search = '', pageData = data()) {
	open(search);
	const view = render(WhatsNew, { props: { data: pageData, form: null } });
	await screen.findAllByRole('link', { name: /Draft entry|Live entry|Old entry/ }).catch(() => {});
	return view;
}
async function submit(button: HTMLElement) {
	await act();
	const form = (button as HTMLButtonElement).form!;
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
		callback = await forms.get(form.getAttribute('action') ?? '')!(input);
	});
	return {
		input,
		finish: async (result: ActionResult) => {
			await act(async () => {
				await callback!({
					...input,
					...frameworkOutcome(result, { form, applyForm: async () => {}, invalidate: () => invalidateAll() })
				});
			});
		}
	};
}

beforeEach(() => {
	invalidateAll.mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	forms.clear();
	navigation.length = 0;
	vi.resetAllMocks();
	open();
});

describe('admin What’s New', () => {
	it('deletes a published entry after confirmation', async () => {
		await renderPage('?entry=live-1');
		const request = await submit(await screen.findByRole('button', { name: 'Delete entry' }));
		expect(request.input.cancel).toHaveBeenCalledOnce();
		await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
		const confirmed = await submit(screen.getByRole('button', { name: 'Delete entry' }));
		expect(confirmed.input.cancel).not.toHaveBeenCalled();
		expect(confirmed.input.formData.get('id')).toBe('live-1');
	});

	it('sends the operator’s calendar date only when publishing', async () => {
		await renderPage('?entry=draft-1');
		const publish = await screen.findByRole('button', { name: 'Publish' });
		const published = await submit(publish);
		expect(published.input.formData.get('publishOn')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		await published.finish({
			type: 'failure',
			status: 400,
			location: '/',
			data: { error: 'Add a paragraph before publishing' }
		});
		const saved = await submit(screen.getByRole('button', { name: 'Save draft' }));
		expect(saved.input.formData.has('publishOn')).toBe(false);
	});

	it('requires a read-only reload after a save whose result is unknown', async () => {
		const view = await renderPage('?entry=draft-1');
		await (
			await submit(await screen.findByRole('button', { name: 'Save draft' }))
		).finish({
			type: 'error',
			status: 500,
			error: { status: 500, message: 'Private transport detail' }
		});
		expect(screen.queryByText(/Private transport detail/)).toBeNull();
		expect(screen.getByRole('button', { name: 'Save draft' })).toHaveProperty('disabled', true);
		invalidateAll.mockClear();
		await fireEvent.click(screen.getByRole('button', { name: 'Reload entries' }));
		expect(screen.getByRole('button', { name: 'Save draft' })).toHaveProperty('disabled', true);
		await act(async () => {
			await view.rerender({ data: data(), form: null });
		});
		await waitFor(() => expect(screen.getByRole('button', { name: 'Save draft' })).toHaveProperty('disabled', false));
		expect(invalidateAll).toHaveBeenCalledOnce();
	});
});
