// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeletionRequestApproval } from '$features/deletion-requests/contracts';
import Page from './+page.svelte';

const navigation = vi.hoisted(() => ({ invalidate: vi.fn() }));
const feedback = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('$app/navigation', () => navigation);
vi.mock('$lib/stores/toast.svelte', () => ({ toastStore: feedback }));

function request(id: string, overrides: Partial<DeletionRequestApproval> = {}): DeletionRequestApproval {
	return {
		id,
		status: 'pending',
		requested_by_email: `${id}@example.com`,
		resource_description: `Record ${id}`,
		resource_type: 'personnel',
		resource_url: null,
		created_at: '2026-10-19T10:00:00Z',
		denial_reason: null,
		...overrides
	};
}

function data(orgId: string, pendingRequests = [request(orgId)], orgUrlSegment = `slug-${orgId}`) {
	return { orgId, orgUrlSegment, pendingRequests } as unknown as ComponentProps<typeof Page>['data'];
}

function mount(pendingRequests?: DeletionRequestApproval[]) {
	return render(Page, { data: data('a', pendingRequests), form: null, params: { orgId: 'slug-a' } });
}

function row(description: string) {
	const element = screen.getAllByRole('listitem').find((item) => within(item).queryAllByText(description).length > 0);
	if (!element) throw new Error(`Missing request row: ${description}`);
	return within(element);
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
}

async function deny(reason: string, description = 'Record a') {
	await fireEvent.click(row(description).getByRole('button', { name: `Deny ${description}` }));
	await fireEvent.input(reasonField(), { target: { value: reason } });
}

function reasonField() {
	return screen.getByRole('textbox', { name: 'Denial reason' }) as HTMLInputElement;
}

function denyRequest() {
	return screen.getByRole('button', { name: /Deny request/ }) as HTMLButtonElement;
}

function currentDraft(value: string, busy = false) {
	expect(reasonField().value).toBe(value);
	expect(reasonField().readOnly).toBe(busy);
	expect(denyRequest().getAttribute('aria-disabled')).toBe(busy ? 'true' : null);
}

function noFeedback() {
	expect(screen.queryByRole('alert')).toBeNull();
	expect(feedback.error).not.toHaveBeenCalled();
	expect(feedback.warning).not.toHaveBeenCalled();
	expect(feedback.success).not.toHaveBeenCalled();
}

async function settle(promise: Promise<unknown>) {
	await promise.catch(() => undefined);
	await tick();
}

beforeEach(() => {
	navigation.invalidate.mockResolvedValue(undefined);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

describe('Approvals review', () => {
	it('sends the reason with Deny request, refreshes only the pending approvals read and shows the refreshed list', async () => {
		const send = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
		vi.stubGlobal('fetch', send);
		const view = mount([request('a'), request('b')]);
		navigation.invalidate.mockImplementation(async (dependency: string) => {
			if (dependency === 'app:settings-pending-approvals')
				await view.rerender({ data: data('a', [request('b'), request('c')]) });
		});
		await deny('Wrong soldier. Keep the current card.');
		await fireEvent.click(denyRequest());

		await waitFor(() => expect(row('Record c').getByRole('button', { name: 'Deny Record c' })).toBeTruthy());
		expect(send).toHaveBeenCalledWith('/org/slug-a/api/deletion-requests/review', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: 'a', action: 'deny', denialReason: 'Wrong soldier. Keep the current card.' })
		});
		expect(screen.queryByText('Record a')).toBeNull();
		expect(screen.getByText(/^2 waiting/)).toBeTruthy();
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Deny Record b' }));
	});
});

describe('Approvals review lifetime', () => {
	it('discards late A success while B retains its own pending denial', async () => {
		const a = deferred<Response>();
		const b = deferred<Response>();
		const send = vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
		vi.stubGlobal('fetch', send);
		const view = mount();
		await fireEvent.click(screen.getByRole('button', { name: /^Approve/ }));
		await view.rerender({ data: data('b') });
		await deny('B still required', 'Record b');
		await fireEvent.click(denyRequest());
		a.resolve(new Response(null, { status: 200 }));
		await settle(a.promise);
		currentDraft('B still required', true);
		noFeedback();
		expect(navigation.invalidate).not.toHaveBeenCalled();
		expect(send).toHaveBeenNthCalledWith(2, '/org/slug-b/api/deletion-requests/review', expect.any(Object));
		b.resolve(new Response(null, { status: 200 }));
		await waitFor(() => expect(navigation.invalidate).toHaveBeenCalledOnce());
		expect(screen.queryByText('Record b')).toBeNull();
	});
});
