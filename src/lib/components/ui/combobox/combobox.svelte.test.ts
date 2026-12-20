// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync, tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ComboboxInDialog from './ComboboxInDialog.test-support.svelte';

afterEach(cleanup);

// A real event runs microtasks between listeners, so Svelte flushes after each one.
// Synthetic events don't, so each document listener flushes on its own here.
const wrapped = new WeakMap<EventListenerOrEventListenerObject, EventListener>();
const addEventListener = document.addEventListener.bind(document);
const removeEventListener = document.removeEventListener.bind(document);
beforeEach(() => {
	vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
		if (!listener) return;
		const flushing: EventListener = function (this: Document, event) {
			if (typeof listener === 'function') listener.call(this, event);
			else listener.handleEvent(event);
			flushSync();
		};
		wrapped.set(listener, flushing);
		addEventListener(type, flushing, options);
	});
	vi.spyOn(document, 'removeEventListener').mockImplementation((type, listener, options) => {
		if (listener) removeEventListener(type, wrapped.get(listener) ?? listener, options);
	});
});
afterEach(() => vi.restoreAllMocks());

async function openWithOnePick() {
	const onClose = vi.fn();
	const onSubmit = vi.fn();
	render(ComboboxInDialog, { props: { onClose, onSubmit } });
	const input = screen.getByRole('combobox', { name: 'Members' });
	await fireEvent.focus(input);
	await tick();
	await fireEvent.click(screen.getByRole('option', { name: /SPC Able/ }));
	await tick();
	return { input, onClose, onSubmit };
}

describe('Combobox inside a dialog', () => {
	it('closes the list after a pick so the footer button is reachable', async () => {
		const { input, onSubmit } = await openWithOnePick();

		expect(input.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(screen.getByRole('button', { name: 'Start onboarding for 1' }));
		expect(onSubmit).toHaveBeenCalledWith(['able']);
	});

	it('picks with the keyboard again after the list is reopened', async () => {
		render(ComboboxInDialog, { props: { onClose: vi.fn(), onSubmit: vi.fn() } });
		const input = screen.getByRole('combobox', { name: 'Members' });
		const press = async (key: string) => {
			await fireEvent.keyDown(input, { key });
			await new Promise((resolve) => setTimeout(resolve, 30));
		};

		await press('ArrowDown');
		await press('Enter');
		expect(screen.getByRole('button', { name: 'Start onboarding for 1' })).toBeTruthy();

		await press('ArrowDown');
		await press('ArrowDown');
		await press('Enter');
		expect(screen.getByRole('button', { name: 'Start onboarding for 2' })).toBeTruthy();
	});

	it('closes only the list on Escape and keeps the dialog and the selection', async () => {
		const { input, onClose, onSubmit } = await openWithOnePick();
		await fireEvent.input(input, { target: { value: 'Ba' } });
		await tick();
		expect(input.getAttribute('aria-expanded')).toBe('true');

		await fireEvent.keyDown(input, { key: 'Escape' });
		await tick();

		expect(input.getAttribute('aria-expanded')).toBe('false');
		expect(onClose).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Start onboarding for 1' }));
		expect(onSubmit).toHaveBeenCalledWith(['able']);
	});

	it('closes only the list on a press outside the dialog', async () => {
		const { input, onClose } = await openWithOnePick();
		await fireEvent.input(input, { target: { value: 'Ba' } });
		await tick();

		const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!;
		const outside = { pointerType: 'mouse', button: 0, clientX: 5, clientY: 5 };
		await fireEvent.pointerDown(overlay, outside);
		await fireEvent.pointerUp(overlay, outside);
		await fireEvent.click(overlay, outside);
		await new Promise((resolve) => setTimeout(resolve, 30));

		expect(input.getAttribute('aria-expanded')).toBe('false');
		expect(onClose).not.toHaveBeenCalled();
	});
});
