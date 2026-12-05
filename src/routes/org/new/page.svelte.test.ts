// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { enhanceRequests, simulateEnhance } from '$lib/test-support/sveltekitEnhance';

const { pageState } = vi.hoisted(() => ({ pageState: { status: 200 } }));
vi.mock('$app/forms', () => ({ enhance: simulateEnhance }));
vi.mock('$app/state', () => ({ page: pageState }));

import Page from './+page.svelte';
import type { PageData } from './$types';

afterEach(() => {
	cleanup();
	pageState.status = 200;
	enhanceRequests.length = 0;
});

function makePageData(overrides: Partial<PageData> = {}): PageData {
	return {
		viewer: null,
		emailConfirmed: true,
		emailConfirmationUnavailable: false,
		userEmail: 'owner@example.com',
		emailConfirmationMessage: undefined,
		requestId: 'load-request-id',
		...overrides
	} as PageData;
}

describe('/org/new page', () => {
	it('keeps the request id and the name typed since submitting when a failure arrives', async () => {
		pageState.status = 503;
		const view = render(Page, { props: { data: makePageData(), form: null } });
		const requestId = () => (document.querySelector('input[name="requestId"]') as HTMLInputElement).value;
		const name = screen.getByLabelText('Organization name') as HTMLInputElement;
		expect(requestId()).toBe('load-request-id');
		await fireEvent.input(name, { target: { value: '2nd Battalion' } });

		await view.rerender({
			form: { error: 'We could not confirm that.', name: '1st Battalion', requestId: 'load-request-id' }
		});

		expect(requestId()).toBe('load-request-id');
		expect(name.value).toBe('2nd Battalion');
		expect(screen.getByRole('alert').textContent?.trim()).toBe('We could not confirm that.');
		expect(name.getAttribute('aria-invalid')).toBeNull();
	});

	it('keeps focus on Create and sends one request while creation is pending', async () => {
		render(Page, { props: { data: makePageData(), form: null } });
		await fireEvent.input(screen.getByLabelText('Organization name'), { target: { value: '2nd Battalion' } });
		const create = screen.getByRole('button', { name: 'Create and start setup' }) as HTMLButtonElement;
		create.focus();

		await fireEvent.click(create);
		await fireEvent.click(create);

		expect(enhanceRequests).toHaveLength(1);
		expect(create.disabled).toBe(false);
		expect(create.getAttribute('aria-disabled')).toBe('true');
		expect(create.textContent).toContain('2nd Battalion');
		expect(document.activeElement).toBe(create);
	});
});
