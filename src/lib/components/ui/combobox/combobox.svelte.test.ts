// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync, tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ComboboxInDialog from './ComboboxInDialog.test-support.svelte';
import ComboboxChips from './ComboboxChips.test-support.svelte';
import ComboboxTrigger from './ComboboxTrigger.test-support.svelte';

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

// The same dialog below Tailwind's `sm`: it opens as a bottom sheet, and so does its picker. These cases
// live here because the browser-environment file budget is full.
const setViewport = (width: number) =>
	(window as unknown as { happyDOM: { setViewport: (size: { width: number }) => void } }).happyDOM.setViewport({
		width
	});

const sheets = () => document.querySelectorAll<HTMLElement>('[data-slot="sheet-content"][data-state="open"]');

async function settle() {
	await tick();
	await new Promise((resolve) => setTimeout(resolve, 30));
}

async function drag(sheet: HTMLElement, distance: number) {
	const from = sheet.querySelector('[data-slot="sheet-grabber"]')!;
	await fireEvent.touchStart(from, { touches: [{ clientX: 100, clientY: 100 }] });
	await fireEvent.touchMove(from, { touches: [{ clientX: 100, clientY: 100 + distance }] });
	await fireEvent.touchEnd(from, { touches: [] });
	await settle();
}

function renderDialog(closeBlocked = false, onInteractOutside?: (event: Event) => void) {
	const onClose = vi.fn();
	render(ComboboxInDialog, { props: { onClose, onSubmit: vi.fn(), closeBlocked, onInteractOutside } });
	return onClose;
}

describe('AppDialog on a phone', () => {
	beforeEach(() => setViewport(390));
	afterEach(() => setViewport(1024));

	it('opens as a bottom sheet, and stays a centered dialog from 640px up', () => {
		renderDialog();
		expect(sheets()[0]?.dataset.side).toBe('bottom');
		cleanup();

		setViewport(640);
		renderDialog();
		expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
		expect(sheets()).toHaveLength(0);
	});

	it('closes on a long drag down and snaps back from a short one', async () => {
		const onClose = renderDialog();

		await drag(sheets()[0], 40);
		expect(onClose).not.toHaveBeenCalled();
		expect(sheets()[0].style.translate).toBe('');

		await drag(sheets()[0], 160);
		expect(onClose).toHaveBeenCalledOnce();
	});

	it('keeps focus in the sheet when the backdrop is pressed', () => {
		renderDialog(true);

		const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
		document.querySelector('[data-slot="sheet-overlay"]')!.dispatchEvent(press);

		expect(press.defaultPrevented).toBe(true);
	});

	it('ignores a drag while closing is blocked, as it ignores a press outside', async () => {
		const onClose = renderDialog(true);

		await drag(sheets()[0], 300);

		expect(onClose).not.toHaveBeenCalled();
		expect(sheets()).toHaveLength(1);
		expect(sheets()[0].style.translate).toBe('');
	});

	it('hands a drag to the outside-press handler, which may keep the sheet open', async () => {
		const onInteractOutside = vi.fn((event: Event) => event.preventDefault());
		const onClose = renderDialog(false, onInteractOutside);

		await drag(sheets()[0], 160);

		expect(onInteractOutside).toHaveBeenCalledOnce();
		expect(onClose).not.toHaveBeenCalled();
	});

	it('opens the picker as a second sheet that a pick or Escape closes on its own', async () => {
		const onClose = renderDialog();
		const input = screen.getByRole('combobox', { name: 'Members' });

		await fireEvent.focus(input);
		await settle();
		expect(sheets()).toHaveLength(2);
		await fireEvent.click(screen.getByRole('option', { name: /SPC Able/ }));
		await settle();
		expect(sheets()).toHaveLength(1);
		expect(screen.getByRole('button', { name: 'Start onboarding for 1' })).toBeTruthy();

		await fireEvent.focus(input);
		await settle();
		expect(sheets()).toHaveLength(2);
		await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
		await settle();
		expect(sheets()).toHaveLength(1);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('removes the last chip on Backspace in the search of the sheet that covers the chips', async () => {
		renderDialog();
		const input = screen.getByRole('combobox', { name: 'Members' });
		await fireEvent.focus(input);
		await settle();
		await fireEvent.click(screen.getByRole('option', { name: /SPC Able/ }));
		await settle();
		await fireEvent.focus(input);
		await settle();

		await fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
		await settle();

		expect(screen.getByRole('button', { name: 'Start onboarding for 0' })).toBeTruthy();
	});
});

describe('Combobox trigger keyboard', () => {
	const activeOption = () => document.querySelector('[role="option"][data-selected]')?.textContent?.trim();
	const pressOnTrigger = async (key: string) => {
		await fireEvent.keyDown(screen.getByRole('button', { name: 'Rank' }), { key });
		await new Promise((resolve) => setTimeout(resolve, 30));
	};

	it('opens on ArrowUp with the last option active when none is selected', async () => {
		render(ComboboxTrigger);

		await pressOnTrigger('ArrowUp');

		expect(screen.getByRole('button', { name: 'Rank' }).getAttribute('aria-expanded')).toBe('true');
		expect(activeOption()).toBe('SSG');
	});

	it('opens on ArrowUp with the selected option active', async () => {
		render(ComboboxTrigger, { props: { value: 'sgt' } });

		await pressOnTrigger('ArrowUp');

		expect(screen.getByRole('button', { name: 'Rank' }).getAttribute('aria-expanded')).toBe('true');
		expect(activeOption()).toBe('SGT');
	});

	it('reopens a closed multiple picker with ArrowUp on the last option', async () => {
		render(ComboboxChips);
		const input = screen.getByRole('combobox', { name: 'Roles' });
		input.focus();
		await fireEvent.keyDown(input, { key: 'Escape' });
		expect(input.getAttribute('aria-expanded')).toBe('false');

		await fireEvent.keyDown(input, { key: 'ArrowUp' });
		await new Promise((resolve) => setTimeout(resolve, 30));

		expect(input.getAttribute('aria-expanded')).toBe('true');
		expect(activeOption()).toBe('Sniper');
	});
});
