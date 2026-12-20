import { fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';

/** Escape, from wherever focus is. */
export async function pressEscape(): Promise<void> {
	await fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
	await tick();
}

/** A press on the backdrop of the open dialog. */
export async function pressBackdrop(): Promise<void> {
	const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!;
	const at = { pointerType: 'mouse', button: 0, clientX: 5, clientY: 5 };
	await fireEvent.pointerDown(overlay, at);
	await fireEvent.pointerUp(overlay, at);
	await fireEvent.click(overlay, at);
	// The dismissible layer reads an outside press on a short delay.
	await new Promise((resolve) => setTimeout(resolve, 30));
}
