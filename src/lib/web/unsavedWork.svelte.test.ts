import { beforeEach, expect, it, vi } from 'vitest';
import type { WorkState } from '$lib/stores/core/unsavedWork.svelte';
import { confirmDiscard, guardUnsavedWork } from './unsavedWork.svelte';

const { register, goto } = vi.hoisted(() => ({ register: vi.fn(), goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ beforeNavigate: register, goto }));

const info = vi.hoisted(() => vi.fn());
vi.mock('$lib/stores/toast.svelte', () => ({ toastStore: { info } }));

const url = new URL('https://app.test/org/bravo/roster?q=able#row');

function navigate(overrides = {}) {
	const cancel = vi.fn();
	const event = { type: 'link', to: { url }, cancel, ...overrides };
	for (const [callback] of register.mock.calls) callback(event);
	return cancel;
}

beforeEach(() => {
	info.mockClear();
	register.mockClear();
	goto.mockReset();
});

it('keeps the next departure protected after cancelling a switch or a failed save', async () => {
	let state: WorkState = 'dirty';
	const discard = confirmDiscard(() => state);
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	expect(discard.open).toBe(true);
	discard.cancel();
	expect(discard.open).toBe(false);
	state = 'saving';
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	expect(discard.open).toBe(false);
	state = 'dirty';
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	expect(discard.open).toBe(true);
	expect(goto).not.toHaveBeenCalled();
});

it('leaves shallow changes alone and retries browser history once after confirmation', async () => {
	const go = vi.fn();
	vi.stubGlobal('history', { go });
	const discard = confirmDiscard(() => 'dirty');
	expect(navigate({ shallow: true, from: { url } })).not.toHaveBeenCalled();
	const back = { type: 'popstate', delta: -2 };
	expect(navigate(back)).toHaveBeenCalledOnce();
	await Promise.resolve();
	discard.confirm();
	expect(go).toHaveBeenCalledExactlyOnceWith(-2);
	expect(navigate(back)).not.toHaveBeenCalled();
	expect(navigate(back)).toHaveBeenCalledOnce();
	await Promise.resolve();
	vi.unstubAllGlobals();
});

it('asks each editor before leaving and preserves the full destination', async () => {
	const first = confirmDiscard(() => 'dirty');
	const second = confirmDiscard(() => 'dirty');
	goto.mockImplementation(() => expect(navigate()).not.toHaveBeenCalled());
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	expect(first.open).toBe(true);
	expect(second.open).toBe(false);
	first.confirm();
	expect(goto).not.toHaveBeenCalled();
	expect(second.open).toBe(true);
	second.confirm();
	expect(goto).toHaveBeenCalledExactlyOnceWith(url, { replace: true });
});

it('does not offer discard when another editor is writing', async () => {
	const first = confirmDiscard(() => 'dirty');
	guardUnsavedWork(() => 'saving');
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	expect(first.open).toBe(false);
	expect(info).toHaveBeenCalledOnce();
});

it('explains blocked navigation when the dialog owns cancellation', async () => {
	guardUnsavedWork(() => 'dirty');
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	expect(info).toHaveBeenCalledOnce();
});

it('permits the saved destination once and keeps guarding after a failed redirect', async () => {
	vi.stubGlobal('location', { href: url.href });
	const form = confirmDiscard(() => 'dirty');
	goto.mockImplementationOnce(() => {
		expect(navigate()).not.toHaveBeenCalled();
		throw new Error('redirect failed');
	});
	await expect(form.saved(url.pathname + url.search + url.hash)).rejects.toThrow('redirect failed');
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	expect(form.open).toBe(true);
	vi.unstubAllGlobals();
});

it('explains an external departure during a save without asking to discard', () => {
	const saving = vi.fn();
	const prompt = vi.fn();
	guardUnsavedWork(() => 'saving', prompt, saving);
	expect(navigate({ willUnload: true })).toHaveBeenCalledOnce();
	expect(saving).toHaveBeenCalledOnce();
	expect(prompt).not.toHaveBeenCalled();
});

it('protects a fresh draft opened while another editor awaits confirmation', async () => {
	let state: WorkState = 'dirty';
	const first = confirmDiscard(() => state);
	const second = confirmDiscard(() => 'dirty');
	navigate();
	await Promise.resolve();
	state = 'clean';
	first.confirm();
	expect(second.open).toBe(true);
	state = 'dirty';
	second.confirm();
	expect(goto).not.toHaveBeenCalled();
	expect(first.open).toBe(true);
	first.confirm();
	expect(goto).toHaveBeenCalledOnce();
});

it('protects an initially clean editor changed during another confirmation', async () => {
	let state: WorkState = 'clean';
	const first = confirmDiscard(() => state);
	const second = confirmDiscard(() => 'dirty');
	expect(navigate()).toHaveBeenCalledOnce();
	await Promise.resolve();
	state = 'dirty';
	second.confirm();
	expect(first.open).toBe(true);
	first.cancel();
	expect(goto).not.toHaveBeenCalled();
});
