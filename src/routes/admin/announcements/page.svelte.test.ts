// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import type { SubmitFunction } from '$app/forms';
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
	render(Banners, { props: { data, form: null } });
	await screen.findByRole('button', { name: 'Turn off Active notice' });
}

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

async function openBanner() {
	await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Unsent title' } });
	await fireEvent.input(screen.getByLabelText('Message'), { target: { value: 'Unsent message' } });
}

describe('banner form ownership', () => {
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
